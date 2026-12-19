import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, IsNull, Not, Repository } from 'typeorm';

import { LessonProgress } from '../lessons/entities/lesson-progress.entity';
import { Lesson } from '../lessons/entities/lesson.entity';
import { PracticeTest } from '../practice-test/entities/practice-test.entity';
import { Domain, TestType } from '../practice-test/enums/practice-test.enums';

import { UpdateTimeRemainingDto } from './dto/update-time-remaining.dto';
import { UpsertAnswerDto } from './dto/upsert-answer.dto';
import { TestAttempt } from './entities/test-attempt.entity';
import { UserAnswer } from './entities/user-answer.entity';
import { getAttemptModules, getRouteForModule1, isAdaptiveTest } from './utils/attempt-modules';
import { buildScoreDistribution, CHECK_IN_RANGE, FULL_TEST_RANGE, ScoreDistribution } from './utils/score-distribution';
import { buildScoreReport, scoreModule, ScoreReport } from './utils/score-test';

@Injectable()
export class TestAttemptService {
    constructor(
        @InjectRepository(TestAttempt)
        private readonly testAttemptRepository: Repository<TestAttempt>,

        @InjectRepository(UserAnswer)
        private readonly userAnswerRepository: Repository<UserAnswer>,

        @InjectRepository(PracticeTest)
        private readonly practiceTestRepository: Repository<PracticeTest>,

        @InjectRepository(Lesson)
        private readonly lessonRepository: Repository<Lesson>,

        @InjectRepository(LessonProgress)
        private readonly lessonProgressRepository: Repository<LessonProgress>,
    ) {}

    async getOne(attemptId: string, userId: string) {
        const testAttempt = await this.getOwnedAttempt(attemptId, userId);
        return this.toAttemptResponse(testAttempt);
    }

    async getAllCompleted(userId: string) {
        // Custom packets are included but flagged, so they can be kept out of progress tracking and charts
        const completedTests = await this.testAttemptRepository.find({
            where: { userId, completedAt: Not(IsNull()) },
            relations: { test: true, answers: true },
            order: { completedAt: 'DESC' },
        });

        const testIds = [...new Set(completedTests.map((testAttempt) => testAttempt.testId))];

        const tests = await this.practiceTestRepository.find({
            where: { id: In(testIds) },
            relations: { sections: { modules: { questions: { answerChoices: true } } } },
        });

        const testById = new Map(tests.map((test) => [test.id, test]));

        return completedTests.map((testAttempt) => {
            const test = testById.get(testAttempt.testId)!;
            const scoreReport = buildScoreReport(testAttempt.id, test, testAttempt.answers, testAttempt.moduleRoutes);

            return {
                id: testAttempt.id,
                testId: testAttempt.testId,
                testTitle: testAttempt.test.title,
                isCheckIn: testAttempt.test.type === TestType.CHECK_IN,
                isCustom: testAttempt.test.type === TestType.CUSTOM,
                completedAt: testAttempt.completedAt,
                totalRaw: scoreReport.totalRaw,
                totalQuestions: scoreReport.sections.reduce((sum, section) => sum + section.total, 0),
                totalScaled: scoreReport.totalScaled,
                sections: scoreReport.sections.map((section) => ({
                    name: section.name,
                    scaled: section.scaled,
                })),
            };
        });
    }

    async getUnfinishedPackets(userId: string) {
        const attempts = await this.testAttemptRepository.find({
            where: { userId, completedAt: IsNull(), test: { type: TestType.CUSTOM } },
            relations: { test: true },
            order: { startedAt: 'DESC' },
        });

        return attempts.map((attempt) => ({
            id: attempt.id,
            testId: attempt.testId,
            testTitle: attempt.test.title,
            startedAt: attempt.startedAt,
        }));
    }

    async startOrResume(testId: string, userId: string) {
        const test = await this.practiceTestRepository.findOne({ where: { id: testId } });

        if (!test || (test.type === TestType.CUSTOM && test.ownerId !== userId)) {
            throw new NotFoundException(`Practice test ${testId} not found.`);
        }

        if (test.type === TestType.CHECK_IN && test.domain) {
            await this.assertDomainLessonsWatched(test.domain, userId);
        }

        await this.testAttemptRepository.createQueryBuilder().insert().into(TestAttempt).values({ userId, testId, startedAt: new Date() }).orIgnore().execute();

        const activeAttempt = await this.testAttemptRepository.findOneOrFail({
            where: { userId, testId, completedAt: IsNull() },
            relations: { answers: true },
        });

        return this.toAttemptResponse(activeAttempt);
    }

    private async assertDomainLessonsWatched(domain: Domain, userId: string): Promise<void> {
        const lessons = await this.lessonRepository.find({ where: { domain }, select: { id: true } });

        if (lessons.length === 0) {
            return;
        }

        const watchedCount = await this.lessonProgressRepository.count({
            where: { userId, lessonId: In(lessons.map((lesson) => lesson.id)) },
        });

        if (watchedCount < lessons.length) {
            throw new ForbiddenException('Watch all lessons in this domain before taking its check-in test.');
        }
    }

    async upsertAnswer(attemptId: string, questionId: string, dto: UpsertAnswerDto, userId: string): Promise<void> {
        const testAttempt = await this.getActiveAttempt(attemptId, userId);

        const test = await this.practiceTestRepository.findOneOrFail({
            where: { id: testAttempt.testId },
            relations: { sections: { modules: { questions: true } } },
        });

        const currentModule = getAttemptModules(test, testAttempt.moduleRoutes)[testAttempt.currentModuleIndex];

        if (!currentModule.module.questions.some((question) => question.id === questionId)) {
            throw new BadRequestException("This question isn't in your current module.");
        }

        let answer = await this.userAnswerRepository.findOne({
            where: { testAttemptId: attemptId, questionId },
        });

        if (!answer) {
            answer = this.userAnswerRepository.create({
                testAttemptId: testAttempt.id,
                questionId,
            });
        }

        answer.selectedChoiceId = dto.selectedChoiceId ?? null;

        if (answer.selectedChoiceId) {
            answer.answeredAt = new Date();
        }

        await this.userAnswerRepository.save(answer);
    }

    async advanceModule(attemptId: string, userId: string) {
        const testAttempt = await this.getActiveAttempt(attemptId, userId);

        const test = await this.practiceTestRepository.findOneOrFail({
            where: { id: testAttempt.testId },
            relations: { sections: { modules: { questions: { answerChoices: true } } } },
        });

        const modules = getAttemptModules(test, testAttempt.moduleRoutes);

        if (testAttempt.currentModuleIndex >= modules.length - 1) {
            throw new BadRequestException('This is already the last module.');
        }

        const finishedModule = modules[testAttempt.currentModuleIndex];

        // Finishing module 1 decides which module 2 the student gets
        if (isAdaptiveTest(test) && finishedModule.module.position === 1) {
            const { correct, total } = scoreModule(finishedModule.module, testAttempt.answers);

            testAttempt.moduleRoutes = {
                ...testAttempt.moduleRoutes,
                [finishedModule.sectionName]: getRouteForModule1(correct, total),
            };
        }

        testAttempt.currentModuleIndex += 1;
        testAttempt.moduleSecondsRemaining = null;
        await this.testAttemptRepository.save(testAttempt);

        return this.toAttemptResponse(testAttempt);
    }

    async updateTimeRemaining(attemptId: string, dto: UpdateTimeRemainingDto, userId: string): Promise<void> {
        const testAttempt = await this.getActiveAttempt(attemptId, userId);

        testAttempt.moduleSecondsRemaining = dto.secondsRemaining;
        await this.testAttemptRepository.save(testAttempt);
    }

    async submit(attemptId: string, userId: string) {
        const testAttempt = await this.getOwnedAttempt(attemptId, userId);

        if (!testAttempt.completedAt) {
            testAttempt.completedAt = new Date();
            await this.testAttemptRepository.save(testAttempt);
        }

        return this.toAttemptResponse(testAttempt);
    }

    async getScore(attemptId: string, userId: string): Promise<ScoreReport> {
        const testAttempt = await this.getSubmittedAttempt(attemptId, userId);

        const test = await this.practiceTestRepository.findOneOrFail({
            where: { id: testAttempt.testId },
            relations: { sections: { modules: { questions: { answerChoices: true } } } },
        });

        return buildScoreReport(testAttempt.id, test, testAttempt.answers, testAttempt.moduleRoutes);
    }

    async getScoreDistribution(attemptId: string, userId: string): Promise<ScoreDistribution> {
        const testAttempt = await this.getSubmittedAttempt(attemptId, userId);

        const test = await this.practiceTestRepository.findOneOrFail({
            where: { id: testAttempt.testId },
            relations: { sections: { modules: { questions: { answerChoices: true } } } },
        });

        const completedAttempts = await this.testAttemptRepository.find({
            where: { testId: testAttempt.testId, completedAt: Not(IsNull()) },
            relations: { answers: true },
        });

        const scores = completedAttempts.map((attempt) => buildScoreReport(attempt.id, test, attempt.answers, attempt.moduleRoutes).totalScaled);

        const userScore = buildScoreReport(testAttempt.id, test, testAttempt.answers, testAttempt.moduleRoutes).totalScaled;

        const range = test.type === TestType.CHECK_IN ? CHECK_IN_RANGE : FULL_TEST_RANGE;

        return buildScoreDistribution(scores, userScore, range);
    }

    // Domain accuracy from completed diagnostic, used to sequence lessons from weakest domain first.
    async getDomainAccuracy(userId: string): Promise<Map<Domain, number> | null> {
        const attempt = await this.testAttemptRepository.findOne({
            where: { userId, completedAt: Not(IsNull()), test: { type: TestType.DIAGNOSTIC } },
            relations: { test: true, answers: true },
            order: { completedAt: 'DESC' },
        });

        if (!attempt) {
            return null;
        }

        const test = await this.practiceTestRepository.findOneOrFail({
            where: { id: attempt.testId },
            relations: { sections: { modules: { questions: { answerChoices: true } } } },
        });

        const scoreReport = buildScoreReport(attempt.id, test, attempt.answers, attempt.moduleRoutes);
        const accuracy = new Map<Domain, number>();

        for (const section of scoreReport.sections) {
            for (const domainScore of section.domains) {
                accuracy.set(domainScore.domain, domainScore.correct / domainScore.total);
            }
        }

        return accuracy;
    }

    async getCompletedTestIds(userId: string, testIds: string[]): Promise<Set<string>> {
        if (testIds.length === 0) {
            return new Set();
        }

        const attempts = await this.testAttemptRepository.find({
            where: { userId, testId: In(testIds), completedAt: Not(IsNull()) },
        });

        return new Set(attempts.map((attempt) => attempt.testId));
    }

    private async getOwnedAttempt(attemptId: string, userId: string): Promise<TestAttempt> {
        const testAttempt = await this.testAttemptRepository.findOne({
            where: { id: attemptId },
            relations: { answers: true },
        });

        if (!testAttempt || testAttempt.userId !== userId) {
            throw new NotFoundException(`Test attempt ${attemptId} not found.`);
        }

        return testAttempt;
    }

    private async getActiveAttempt(attemptId: string, userId: string): Promise<TestAttempt> {
        const testAttempt = await this.getOwnedAttempt(attemptId, userId);

        if (testAttempt.completedAt) {
            throw new ConflictException('This test has already been submitted.');
        }

        return testAttempt;
    }

    private async getSubmittedAttempt(attemptId: string, userId: string): Promise<TestAttempt> {
        const testAttempt = await this.getOwnedAttempt(attemptId, userId);

        if (!testAttempt.completedAt) {
            throw new ForbiddenException('Submit the test to see your score report.');
        }

        return testAttempt;
    }

    private toAttemptResponse(testAttempt: TestAttempt) {
        return {
            id: testAttempt.id,
            testId: testAttempt.testId,
            status: testAttempt.completedAt ? 'completed' : 'in_progress',
            currentModuleIndex: testAttempt.currentModuleIndex,
            moduleSecondsRemaining: testAttempt.moduleSecondsRemaining,
            moduleRoutes: testAttempt.moduleRoutes,
            answers: testAttempt.answers.map((answer) => ({
                questionId: answer.questionId,
                selectedChoiceId: answer.selectedChoiceId,
            })),
        };
    }
}
