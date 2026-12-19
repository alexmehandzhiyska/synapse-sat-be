import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';

import { LessonProgress } from '../lessons/entities/lesson-progress.entity';
import { Lesson } from '../lessons/entities/lesson.entity';
import { PracticeTest } from '../practice-test/entities/practice-test.entity';
import { Difficulty, Domain, ModuleVariant, Section, TestType } from '../practice-test/enums/practice-test.enums';

import { TestAttemptService } from './test-attempt.service';
import { TestAttempt } from './entities/test-attempt.entity';
import { UserAnswer } from './entities/user-answer.entity';

type MockRepository = Partial<Record<keyof Repository<any>, jest.Mock>>;

const createMockQueryBuilder = () => {
    const queryBuilder: any = {};
    queryBuilder.insert = jest.fn(() => queryBuilder);
    queryBuilder.into = jest.fn(() => queryBuilder);
    queryBuilder.values = jest.fn(() => queryBuilder);
    queryBuilder.orIgnore = jest.fn(() => queryBuilder);
    queryBuilder.execute = jest.fn(async () => ({}));
    return queryBuilder;
};

const createMockRepository = (): MockRepository => ({
    findOne: jest.fn(),
    findOneOrFail: jest.fn(),
    find: jest.fn(),
    count: jest.fn(),
    create: jest.fn((data) => data),
    save: jest.fn(async (entity) => entity),
    createQueryBuilder: jest.fn(() => createMockQueryBuilder()),
});

const buildQuestion = (id: string, position: number, domain: Domain) => ({
    id,
    position,
    domain,
    difficulty: Difficulty.EASY,
    passage: null,
    prompt: `Question ${position}`,
    answerChoices: [
        { id: `${id}-correct`, label: 'A', content: 'Correct', isCorrect: true },
        { id: `${id}-wrong`, label: 'B', content: 'Wrong', isCorrect: false },
    ],
});

const buildTest = (type = TestType.CHECK_IN) => ({
    id: 'test-1',
    type,
    sections: [
        {
            name: Section.READING_WRITING,
            modules: [
                {
                    position: 1,
                    questions: [buildQuestion('q1', 1, Domain.CRAFT_AND_STRUCTURE), buildQuestion('q2', 2, Domain.CRAFT_AND_STRUCTURE)],
                },
            ],
        },
        {
            name: Section.MATH,
            modules: [
                {
                    position: 1,
                    questions: [buildQuestion('q3', 1, Domain.ALGEBRA)],
                },
            ],
        },
    ],
});

describe('TestAttemptService', () => {
    let service: TestAttemptService;
    let testAttemptRepository: MockRepository;
    let userAnswerRepository: MockRepository;
    let practiceTestRepository: MockRepository;
    let lessonRepository: MockRepository;
    let lessonProgressRepository: MockRepository;

    beforeEach(async () => {
        testAttemptRepository = createMockRepository();
        userAnswerRepository = createMockRepository();
        practiceTestRepository = createMockRepository();
        lessonRepository = createMockRepository();
        lessonProgressRepository = createMockRepository();

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                TestAttemptService,
                { provide: getRepositoryToken(TestAttempt), useValue: testAttemptRepository },
                { provide: getRepositoryToken(UserAnswer), useValue: userAnswerRepository },
                { provide: getRepositoryToken(PracticeTest), useValue: practiceTestRepository },
                { provide: getRepositoryToken(Lesson), useValue: lessonRepository },
                { provide: getRepositoryToken(LessonProgress), useValue: lessonProgressRepository },
            ],
        }).compile();

        service = module.get(TestAttemptService);
    });

    describe('getOne', () => {
        it('throws NotFoundException when the attempt does not exist', async () => {
            testAttemptRepository.findOne!.mockResolvedValue(null);

            await expect(service.getOne('missing-id', 'user-1')).rejects.toBeInstanceOf(NotFoundException);
        });

        it('throws NotFoundException when the attempt belongs to another user', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'other-user', answers: [] });

            await expect(service.getOne('attempt-1', 'user-1')).rejects.toBeInstanceOf(NotFoundException);
        });

        it('returns the attempt mapped to its response shape', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({
                id: 'attempt-1',
                userId: 'user-1',
                testId: 'test-1',
                currentModuleIndex: 0,
                moduleSecondsRemaining: 120,
                moduleRoutes: { [Section.READING_WRITING]: ModuleVariant.HARD },
                completedAt: null,
                answers: [{ questionId: 'q1', selectedChoiceId: 'choice-1' }],
            });

            const result = await service.getOne('attempt-1', 'user-1');

            expect(result).toEqual({
                id: 'attempt-1',
                testId: 'test-1',
                status: 'in_progress',
                currentModuleIndex: 0,
                moduleSecondsRemaining: 120,
                moduleRoutes: { [Section.READING_WRITING]: ModuleVariant.HARD },
                answers: [{ questionId: 'q1', selectedChoiceId: 'choice-1' }],
            });
        });
    });

    describe('startOrResume', () => {
        it('throws NotFoundException when the practice test does not exist', async () => {
            practiceTestRepository.findOne!.mockResolvedValue(null);

            await expect(service.startOrResume('missing-test', 'user-1')).rejects.toBeInstanceOf(NotFoundException);
        });

        it("hides another student's packet", async () => {
            practiceTestRepository.findOne!.mockResolvedValue({ id: 'test-1', type: TestType.CUSTOM, ownerId: 'user-2' });

            await expect(service.startOrResume('test-1', 'user-1')).rejects.toBeInstanceOf(NotFoundException);
            expect(testAttemptRepository.createQueryBuilder).not.toHaveBeenCalled();
        });

        it('creates the attempt if needed and returns the active attempt', async () => {
            practiceTestRepository.findOne!.mockResolvedValue({ id: 'test-1' });
            testAttemptRepository.findOneOrFail!.mockResolvedValue({
                id: 'attempt-1',
                testId: 'test-1',
                currentModuleIndex: 0,
                completedAt: null,
                answers: [],
            });

            const result = await service.startOrResume('test-1', 'user-1');

            const queryBuilder = testAttemptRepository.createQueryBuilder!.mock.results[0].value;
            expect(queryBuilder.values).toHaveBeenCalledWith(expect.objectContaining({ userId: 'user-1', testId: 'test-1', startedAt: expect.any(Date) }));
            expect(queryBuilder.orIgnore).toHaveBeenCalled();
            expect(result.id).toBe('attempt-1');
        });

        it('resumes with saved time and progress', async () => {
            practiceTestRepository.findOne!.mockResolvedValue({ id: 'test-1' });
            testAttemptRepository.findOneOrFail!.mockResolvedValue({
                id: 'attempt-1',
                testId: 'test-1',
                currentModuleIndex: 2,
                moduleSecondsRemaining: 120,
                moduleRoutes: { [Section.READING_WRITING]: ModuleVariant.EASY },
                completedAt: null,
                answers: [{ questionId: 'q1', selectedChoiceId: 'q1-correct' }],
            });

            const result = await service.startOrResume('test-1', 'user-1');

            expect(result).toEqual({
                id: 'attempt-1',
                testId: 'test-1',
                status: 'in_progress',
                currentModuleIndex: 2,
                moduleSecondsRemaining: 120,
                moduleRoutes: { [Section.READING_WRITING]: ModuleVariant.EASY },
                answers: [{ questionId: 'q1', selectedChoiceId: 'q1-correct' }],
            });
        });

        it('locks check-in until all domain lessons are watched', async () => {
            practiceTestRepository.findOne!.mockResolvedValue({ id: 'test-1', type: TestType.CHECK_IN, domain: Domain.ALGEBRA });
            lessonRepository.find!.mockResolvedValue([{ id: 'lesson-1' }, { id: 'lesson-2' }]);
            lessonProgressRepository.count!.mockResolvedValue(1);

            await expect(service.startOrResume('test-1', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
            expect(lessonRepository.find).toHaveBeenCalledWith(expect.objectContaining({ where: { domain: Domain.ALGEBRA } }));
            expect(testAttemptRepository.createQueryBuilder).not.toHaveBeenCalled();
        });

        it('starts check-in once all domain lessons are watched', async () => {
            practiceTestRepository.findOne!.mockResolvedValue({ id: 'test-1', type: TestType.CHECK_IN, domain: Domain.ALGEBRA });
            lessonRepository.find!.mockResolvedValue([{ id: 'lesson-1' }, { id: 'lesson-2' }]);
            lessonProgressRepository.count!.mockResolvedValue(2);
            testAttemptRepository.findOneOrFail!.mockResolvedValue({ id: 'attempt-1', testId: 'test-1', completedAt: null, answers: [] });

            const result = await service.startOrResume('test-1', 'user-1');

            expect(result.id).toBe('attempt-1');
        });

        it('starts check-in when domain has no lessons', async () => {
            practiceTestRepository.findOne!.mockResolvedValue({ id: 'test-1', type: TestType.CHECK_IN, domain: Domain.ALGEBRA });
            lessonRepository.find!.mockResolvedValue([]);
            testAttemptRepository.findOneOrFail!.mockResolvedValue({ id: 'attempt-1', testId: 'test-1', completedAt: null, answers: [] });

            const result = await service.startOrResume('test-1', 'user-1');

            expect(lessonProgressRepository.count).not.toHaveBeenCalled();
            expect(result.id).toBe('attempt-1');
        });

        it('skips lesson check for non-check-in test', async () => {
            practiceTestRepository.findOne!.mockResolvedValue({ id: 'test-1', type: TestType.STANDARD });
            testAttemptRepository.findOneOrFail!.mockResolvedValue({ id: 'attempt-1', testId: 'test-1', completedAt: null, answers: [] });

            await service.startOrResume('test-1', 'user-1');

            expect(lessonRepository.find).not.toHaveBeenCalled();
        });
    });

    describe('upsertAnswer', () => {
        beforeEach(() => {
            practiceTestRepository.findOneOrFail!.mockResolvedValue(buildTest());
        });

        it('throws NotFoundException when the attempt is not owned by the user', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'other-user', answers: [] });

            await expect(service.upsertAnswer('attempt-1', 'q1', {} as any, 'user-1')).rejects.toBeInstanceOf(NotFoundException);
        });

        it('creates a new answer and marks it answered when a choice is selected', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'user-1', testId: 'test-1', currentModuleIndex: 0, moduleRoutes: {}, answers: [] });
            userAnswerRepository.findOne!.mockResolvedValue(null);

            await service.upsertAnswer('attempt-1', 'q1', { selectedChoiceId: 'choice-1' } as any, 'user-1');

            expect(userAnswerRepository.create).toHaveBeenCalledTimes(1);
            const savedAnswer = userAnswerRepository.save!.mock.calls[0][0];
            expect(savedAnswer).toMatchObject({ testAttemptId: 'attempt-1', questionId: 'q1' });
            expect(savedAnswer.selectedChoiceId).toBe('choice-1');
            expect(savedAnswer.answeredAt).toBeInstanceOf(Date);
        });

        it("updates an existing answer's selected choice", async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'user-1', testId: 'test-1', currentModuleIndex: 0, moduleRoutes: {}, answers: [] });
            const existingAnswer = {
                id: 'answer-1',
                testAttemptId: 'attempt-1',
                questionId: 'q1',
                selectedChoiceId: 'choice-old',
                answeredAt: null,
            };
            userAnswerRepository.findOne!.mockResolvedValue(existingAnswer);

            await service.upsertAnswer('attempt-1', 'q1', { selectedChoiceId: 'choice-new' } as any, 'user-1');

            expect(userAnswerRepository.create).not.toHaveBeenCalled();
            expect(userAnswerRepository.save).toHaveBeenCalledWith(expect.objectContaining({ id: 'answer-1', selectedChoiceId: 'choice-new' }));
        });

        it('clears the selection without setting answeredAt when no choice is provided', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'user-1', testId: 'test-1', currentModuleIndex: 0, moduleRoutes: {}, answers: [] });
            userAnswerRepository.findOne!.mockResolvedValue(null);

            await service.upsertAnswer('attempt-1', 'q1', {} as any, 'user-1');

            const savedAnswer = userAnswerRepository.save!.mock.calls[0][0];
            expect(savedAnswer.selectedChoiceId).toBeNull();
            expect(savedAnswer.answeredAt).toBeUndefined();
        });

        it('rejects question outside current module', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'user-1', testId: 'test-1', currentModuleIndex: 0, moduleRoutes: {}, answers: [] });

            await expect(service.upsertAnswer('attempt-1', 'q3', { selectedChoiceId: 'q3-correct' } as any, 'user-1')).rejects.toBeInstanceOf(BadRequestException);
            expect(userAnswerRepository.save).not.toHaveBeenCalled();
        });

        it('accepts question from later current module', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'user-1', testId: 'test-1', currentModuleIndex: 1, moduleRoutes: {}, answers: [] });
            userAnswerRepository.findOne!.mockResolvedValue(null);

            await service.upsertAnswer('attempt-1', 'q3', { selectedChoiceId: 'q3-correct' } as any, 'user-1');

            expect(userAnswerRepository.save).toHaveBeenCalledWith(expect.objectContaining({ questionId: 'q3', selectedChoiceId: 'q3-correct' }));
        });

        it('rejects submitted attempt', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'user-1', completedAt: new Date('2024-01-01T00:00:00.000Z'), answers: [] });

            await expect(service.upsertAnswer('attempt-1', 'q1', { selectedChoiceId: 'choice-1' } as any, 'user-1')).rejects.toBeInstanceOf(ConflictException);
            expect(userAnswerRepository.save).not.toHaveBeenCalled();
        });
    });

    describe('advanceModule', () => {
        it('throws NotFoundException when the attempt is not owned', async () => {
            testAttemptRepository.findOne!.mockResolvedValue(null);

            await expect(service.advanceModule('attempt-1', 'user-1')).rejects.toBeInstanceOf(NotFoundException);
        });

        it('increments current module index and resets timer', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({
                id: 'attempt-1',
                userId: 'user-1',
                testId: 'test-1',
                currentModuleIndex: 0,
                moduleSecondsRemaining: 120,
                moduleRoutes: {},
                completedAt: null,
                answers: [],
            });
            practiceTestRepository.findOneOrFail!.mockResolvedValue(buildTest());

            const result = await service.advanceModule('attempt-1', 'user-1');

            expect(testAttemptRepository.save).toHaveBeenCalledWith(expect.objectContaining({ currentModuleIndex: 1, moduleSecondsRemaining: null }));
            expect(result.currentModuleIndex).toBe(1);
        });

        it('rejects advancing past last module', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({
                id: 'attempt-1',
                userId: 'user-1',
                testId: 'test-1',
                currentModuleIndex: 1,
                moduleRoutes: {},
                completedAt: null,
                answers: [],
            });

            practiceTestRepository.findOneOrFail!.mockResolvedValue(buildTest());

            await expect(service.advanceModule('attempt-1', 'user-1')).rejects.toBeInstanceOf(BadRequestException);
            expect(testAttemptRepository.save).not.toHaveBeenCalled();
        });

        it('routes to hard module 2 when module 1 meets threshold', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({
                id: 'attempt-1',
                userId: 'user-1',
                testId: 'test-1',
                currentModuleIndex: 0,
                moduleRoutes: {},
                completedAt: null,
                answers: [
                    { questionId: 'q1', selectedChoiceId: 'q1-correct' },
                    { questionId: 'q2', selectedChoiceId: 'q2-correct' },
                ],
            });

            practiceTestRepository.findOneOrFail!.mockResolvedValue(buildTest(TestType.STANDARD));

            await service.advanceModule('attempt-1', 'user-1');

            expect(testAttemptRepository.save).toHaveBeenCalledWith(expect.objectContaining({ moduleRoutes: { [Section.READING_WRITING]: ModuleVariant.HARD } }));
        });

        it("routes to easy module 2 when module 1 doesn't meet threshold", async () => {
            testAttemptRepository.findOne!.mockResolvedValue({
                id: 'attempt-1',
                userId: 'user-1',
                testId: 'test-1',
                currentModuleIndex: 0,
                moduleRoutes: {},
                completedAt: null,
                answers: [
                    { questionId: 'q1', selectedChoiceId: 'q1-correct' },
                    { questionId: 'q2', selectedChoiceId: 'q2-wrong' },
                ],
            });

            practiceTestRepository.findOneOrFail!.mockResolvedValue(buildTest(TestType.STANDARD));

            await service.advanceModule('attempt-1', 'user-1');

            expect(testAttemptRepository.save).toHaveBeenCalledWith(expect.objectContaining({ moduleRoutes: { [Section.READING_WRITING]: ModuleVariant.EASY } }));
        });

        it('does not route non-adaptive test', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({
                id: 'attempt-1',
                userId: 'user-1',
                testId: 'test-1',
                currentModuleIndex: 0,
                moduleRoutes: {},
                completedAt: null,
                answers: [],
            });

            practiceTestRepository.findOneOrFail!.mockResolvedValue(buildTest(TestType.CUSTOM));

            await service.advanceModule('attempt-1', 'user-1');

            expect(testAttemptRepository.save).toHaveBeenCalledWith(expect.objectContaining({ moduleRoutes: {} }));
        });

        it('rejects submitted attempt', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'user-1', completedAt: new Date('2024-01-01T00:00:00.000Z'), answers: [] });

            await expect(service.advanceModule('attempt-1', 'user-1')).rejects.toBeInstanceOf(ConflictException);
            expect(testAttemptRepository.save).not.toHaveBeenCalled();
        });
    });

    describe('updateTimeRemaining', () => {
        it('throws NotFoundException when attempt is not owned', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'other-user', answers: [] });

            await expect(service.updateTimeRemaining('attempt-1', { secondsRemaining: 120 }, 'user-1')).rejects.toBeInstanceOf(NotFoundException);
            expect(testAttemptRepository.save).not.toHaveBeenCalled();
        });

        it('saves seconds remaining', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({
                id: 'attempt-1',
                userId: 'user-1',
                moduleSecondsRemaining: null,
                answers: [],
            });

            await service.updateTimeRemaining('attempt-1', { secondsRemaining: 120 }, 'user-1');

            expect(testAttemptRepository.save).toHaveBeenCalledWith(expect.objectContaining({ id: 'attempt-1', moduleSecondsRemaining: 120 }));
        });

        it('rejects submitted attempt', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'user-1', completedAt: new Date('2024-01-01T00:00:00.000Z'), answers: [] });

            await expect(service.updateTimeRemaining('attempt-1', { secondsRemaining: 120 }, 'user-1')).rejects.toBeInstanceOf(ConflictException);
            expect(testAttemptRepository.save).not.toHaveBeenCalled();
        });
    });

    describe('submit', () => {
        it('throws NotFoundException when the attempt is not owned', async () => {
            testAttemptRepository.findOne!.mockResolvedValue(null);

            await expect(service.submit('attempt-1', 'user-1')).rejects.toBeInstanceOf(NotFoundException);
        });

        it('marks an in-progress attempt as completed', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({
                id: 'attempt-1',
                userId: 'user-1',
                testId: 'test-1',
                currentModuleIndex: 3,
                completedAt: null,
                answers: [],
            });

            const result = await service.submit('attempt-1', 'user-1');

            expect(testAttemptRepository.save).toHaveBeenCalledWith(expect.objectContaining({ completedAt: expect.any(Date) }));
            expect(result.status).toBe('completed');
        });

        it('does not re-save an already completed attempt', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({
                id: 'attempt-1',
                userId: 'user-1',
                testId: 'test-1',
                currentModuleIndex: 3,
                completedAt: new Date('2024-01-01T00:00:00.000Z'),
                answers: [],
            });

            await service.submit('attempt-1', 'user-1');

            expect(testAttemptRepository.save).not.toHaveBeenCalled();
        });
    });

    describe('getScore', () => {
        it('throws NotFoundException when the attempt is not owned', async () => {
            testAttemptRepository.findOne!.mockResolvedValue(null);

            await expect(service.getScore('attempt-1', 'user-1')).rejects.toBeInstanceOf(NotFoundException);
        });

        it('rejects unsubmitted attempt', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'user-1', completedAt: null, answers: [] });

            await expect(service.getScore('attempt-1', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
            expect(practiceTestRepository.findOneOrFail).not.toHaveBeenCalled();
        });

        it('scores the attempt against the test, section by section', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({
                id: 'attempt-1',
                userId: 'user-1',
                testId: 'test-1',
                completedAt: new Date('2024-01-01T00:00:00.000Z'),
                moduleRoutes: {},
                answers: [
                    { questionId: 'q1', selectedChoiceId: 'q1-correct' },
                    { questionId: 'q2', selectedChoiceId: 'q2-wrong' },
                ],
            });
            practiceTestRepository.findOneOrFail!.mockResolvedValue(buildTest());

            const result = await service.getScore('attempt-1', 'user-1');

            expect(result.totalRaw).toBe(1);
            expect(result.totalScaled).toBe(700);
            expect(result.sections.map((section) => section.name)).toEqual([Section.READING_WRITING, Section.MATH]);
        });
    });

    describe('getScoreDistribution', () => {
        it('throws NotFoundException when the attempt is not owned', async () => {
            testAttemptRepository.findOne!.mockResolvedValue(null);

            await expect(service.getScoreDistribution('attempt-1', 'user-1')).rejects.toBeInstanceOf(NotFoundException);
        });

        it('rejects unsubmitted attempt', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({ id: 'attempt-1', userId: 'user-1', completedAt: null, answers: [] });

            await expect(service.getScoreDistribution('attempt-1', 'user-1')).rejects.toBeInstanceOf(ForbiddenException);
            expect(testAttemptRepository.find).not.toHaveBeenCalled();
        });

        it('builds the distribution from every completed attempt on the test', async () => {
            const attempt = {
                id: 'attempt-1',
                userId: 'user-1',
                testId: 'test-1',
                completedAt: new Date('2024-01-01T00:00:00.000Z'),
                moduleRoutes: {},
                answers: [
                    { questionId: 'q1', selectedChoiceId: 'q1-correct' },
                    { questionId: 'q2', selectedChoiceId: 'q2-correct' },
                ],
            };
            testAttemptRepository.findOne!.mockResolvedValue(attempt);
            practiceTestRepository.findOneOrFail!.mockResolvedValue(buildTest());
            testAttemptRepository.find!.mockResolvedValue([attempt]);

            const result = await service.getScoreDistribution('attempt-1', 'user-1');

            expect(result.totalAttempts).toBe(1);
            expect(result.yourScore).toBe(1000);
            expect(result.percentile).toBe(0);
        });

        it('uses 200-800 buckets for check-in test', async () => {
            const attempt = { id: 'attempt-1', userId: 'user-1', testId: 'test-1', completedAt: new Date('2024-01-01T00:00:00.000Z'), moduleRoutes: {}, answers: [] };

            testAttemptRepository.findOne!.mockResolvedValue(attempt);
            practiceTestRepository.findOneOrFail!.mockResolvedValue(buildTest(TestType.CHECK_IN));
            testAttemptRepository.find!.mockResolvedValue([attempt]);

            const result = await service.getScoreDistribution('attempt-1', 'user-1');

            expect(result.buckets[0].bucketStart).toBe(200);
            expect(result.buckets.at(-1)!.bucketEnd).toBe(800);
        });

        it('uses 400-1600 buckets for full test', async () => {
            const attempt = { id: 'attempt-1', userId: 'user-1', testId: 'test-1', completedAt: new Date('2024-01-01T00:00:00.000Z'), moduleRoutes: {}, answers: [] };
            testAttemptRepository.findOne!.mockResolvedValue(attempt);
            practiceTestRepository.findOneOrFail!.mockResolvedValue(buildTest(TestType.STANDARD));
            testAttemptRepository.find!.mockResolvedValue([attempt]);

            const result = await service.getScoreDistribution('attempt-1', 'user-1');

            expect(result.buckets[0].bucketStart).toBe(400);
            expect(result.buckets.at(-1)!.bucketEnd).toBe(1600);
        });
    });

    describe('getDomainAccuracy', () => {
        it('returns null when the user has no completed diagnostic attempt', async () => {
            testAttemptRepository.findOne!.mockResolvedValue(null);

            await expect(service.getDomainAccuracy('user-1')).resolves.toBeNull();
        });

        it('returns per-domain accuracy from the diagnostic attempt', async () => {
            testAttemptRepository.findOne!.mockResolvedValue({
                id: 'attempt-1',
                testId: 'test-1',
                moduleRoutes: {},
                answers: [
                    { questionId: 'q1', selectedChoiceId: 'q1-correct' },
                    { questionId: 'q2', selectedChoiceId: 'q2-wrong' },
                ],
            });
            practiceTestRepository.findOneOrFail!.mockResolvedValue(buildTest());

            const accuracy = await service.getDomainAccuracy('user-1');

            expect(accuracy!.get(Domain.CRAFT_AND_STRUCTURE)).toBe(0.5);
            expect(accuracy!.get(Domain.ALGEBRA)).toBe(0);
        });
    });

    describe('getCompletedTestIds', () => {
        it('returns an empty set without querying when no test ids are given', async () => {
            const result = await service.getCompletedTestIds('user-1', []);

            expect(result).toEqual(new Set());
            expect(testAttemptRepository.find).not.toHaveBeenCalled();
        });

        it('returns the set of completed test ids', async () => {
            testAttemptRepository.find!.mockResolvedValue([{ testId: 'test-1' }, { testId: 'test-2' }]);

            const result = await service.getCompletedTestIds('user-1', ['test-1', 'test-2', 'test-3']);

            expect(result).toEqual(new Set(['test-1', 'test-2']));
        });
    });

    describe('getAllCompleted', () => {
        it('maps each completed attempt to a summary with section scores', async () => {
            const attempt = {
                id: 'attempt-1',
                testId: 'test-1',
                completedAt: new Date('2024-01-01T00:00:00.000Z'),
                test: { title: 'Standard Test' },
                moduleRoutes: {},
                answers: [
                    { questionId: 'q1', selectedChoiceId: 'q1-correct' },
                    { questionId: 'q2', selectedChoiceId: 'q2-correct' },
                ],
            };
            testAttemptRepository.find!.mockResolvedValue([attempt]);
            practiceTestRepository.find!.mockResolvedValue([buildTest()]);

            const [summary] = await service.getAllCompleted('user-1');

            expect(summary).toMatchObject({
                id: 'attempt-1',
                testId: 'test-1',
                testTitle: 'Standard Test',
                totalScaled: 1000,
            });
            expect(summary.sections).toEqual([
                { name: Section.READING_WRITING, scaled: 800 },
                { name: Section.MATH, scaled: 200 },
            ]);
        });

        it('flags completed packet with number correct', async () => {
            const attempt = {
                id: 'attempt-1',
                testId: 'test-1',
                completedAt: new Date('2024-01-01T00:00:00.000Z'),
                test: { title: 'Packet', type: TestType.CUSTOM },
                moduleRoutes: {},
                answers: [
                    { questionId: 'q1', selectedChoiceId: 'q1-correct' },
                    { questionId: 'q2', selectedChoiceId: 'q2-wrong' },
                ],
            };

            testAttemptRepository.find!.mockResolvedValue([attempt]);
            practiceTestRepository.find!.mockResolvedValue([buildTest(TestType.CUSTOM)]);

            const [summary] = await service.getAllCompleted('user-1');

            expect(summary).toMatchObject({ isCustom: true, totalRaw: 1, totalQuestions: 3 });
        });

        it('loads each test once and keeps the attempts in order', async () => {
            const buildAttempt = (id: string, testId: string, answers: object[] = []) => ({ id, testId, test: { title: testId }, moduleRoutes: {}, answers });

            testAttemptRepository.find!.mockResolvedValue([buildAttempt('attempt-3', 'test-1', [{ questionId: 'q1', selectedChoiceId: 'q1-correct' }]), buildAttempt('attempt-2', 'test-2'), buildAttempt('attempt-1', 'test-1')]);
            practiceTestRepository.find!.mockResolvedValue([{ ...buildTest(), id: 'test-2' }, buildTest()]);

            const summaries = await service.getAllCompleted('user-1');

            expect(practiceTestRepository.find).toHaveBeenCalledTimes(1);
            expect(practiceTestRepository.find).toHaveBeenCalledWith(expect.objectContaining({ where: { id: In(['test-1', 'test-2']) } }));
            expect(summaries.map(({ id, testId, totalRaw }) => ({ id, testId, totalRaw }))).toEqual([
                { id: 'attempt-3', testId: 'test-1', totalRaw: 1 },
                { id: 'attempt-2', testId: 'test-2', totalRaw: 0 },
                { id: 'attempt-1', testId: 'test-1', totalRaw: 0 },
            ]);
        });
    });

    describe('getUnfinishedPackets', () => {
        it("lists user's unfinished packets", async () => {
            const startedAt = new Date('2024-01-01T00:00:00.000Z');
            testAttemptRepository.find!.mockResolvedValue([{ id: 'attempt-1', testId: 'test-1', startedAt, test: { title: 'Packet' } }]);

            const result = await service.getUnfinishedPackets('user-1');

            expect(testAttemptRepository.find).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: expect.objectContaining({ userId: 'user-1', test: { type: TestType.CUSTOM } }),
                }),
            );

            expect(result).toEqual([{ id: 'attempt-1', testId: 'test-1', testTitle: 'Packet', startedAt }]);
        });
    });
});
