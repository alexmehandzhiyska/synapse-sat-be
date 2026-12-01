import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, Repository } from 'typeorm';

import { TestType } from '../practice-test/enums/practice-test.enums';
import { TestAttempt } from '../test-attempt/entities/test-attempt.entity';
import { SAT_TEST_DATES } from './constants/study-plan.constants';
import { UpsertStudyPlanDto } from './dto/upsert-study-plan.dto';
import { StudyPlan } from './entities/study-plan.entity';

const getToday = () => new Date().toISOString().split('T')[0];

@Injectable()
export class StudyPlanService {
    constructor(
        @InjectRepository(StudyPlan) private readonly studyPlanRepository: Repository<StudyPlan>,
        @InjectRepository(TestAttempt) private readonly testAttemptRepository: Repository<TestAttempt>,
    ) {}

    getTestDates() {
        const today = getToday();
        return SAT_TEST_DATES.filter((date) => date >= today);
    }

    async getOne(userId: string) {
        const studyPlan = await this.studyPlanRepository.findOne({
            where: { userId },
        });

        if (!studyPlan) {
            return null;
        }

        return {
            goalScore: studyPlan.goalScore,
            prepStartDate: studyPlan.prepStartDate,
            testDate: studyPlan.testDate,
        };
    }

    async upsert(userId: string, upsertStudyPlanDto: UpsertStudyPlanDto) {
        let studyPlan = await this.studyPlanRepository.findOne({
            where: { userId },
        });

        // The plan is built from the diagnostic score, so a new plan needs a finished diagnostic first
        if (!studyPlan) {
            const diagnosticCount = await this.testAttemptRepository.count({
                where: { userId, completedAt: Not(IsNull()), test: { type: TestType.DIAGNOSTIC } },
            });

            if (diagnosticCount === 0) {
                throw new ForbiddenException('Take the diagnostic test before setting up your study plan.');
            }
        }

        // A plan that has already started keeps its past start date - only a new one must be today or later
        const isNewStartDate = studyPlan?.prepStartDate !== upsertStudyPlanDto.prepStartDate;

        if (isNewStartDate && upsertStudyPlanDto.prepStartDate < getToday()) {
            throw new BadRequestException('Your starting date needs to be today or later.');
        }

        if (upsertStudyPlanDto.testDate < getToday()) {
            throw new BadRequestException('Your test date has already passed. Pick an upcoming one.');
        }

        if (upsertStudyPlanDto.prepStartDate > upsertStudyPlanDto.testDate) {
            throw new BadRequestException('Your starting date needs to be before your test date.');
        }

        if (!studyPlan) {
            studyPlan = this.studyPlanRepository.create({ userId });
        }

        studyPlan.goalScore = upsertStudyPlanDto.goalScore;
        studyPlan.prepStartDate = upsertStudyPlanDto.prepStartDate;
        studyPlan.testDate = upsertStudyPlanDto.testDate;

        await this.studyPlanRepository.save(studyPlan);

        return {
            goalScore: studyPlan.goalScore,
            prepStartDate: studyPlan.prepStartDate,
            testDate: studyPlan.testDate,
        };
    }
}
