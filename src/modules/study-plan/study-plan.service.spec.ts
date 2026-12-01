import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { TestType } from '../practice-test/enums/practice-test.enums';
import { TestAttempt } from '../test-attempt/entities/test-attempt.entity';
import { StudyPlanService } from './study-plan.service';
import { StudyPlan } from './entities/study-plan.entity';

type MockRepository = Partial<Record<keyof Repository<any>, jest.Mock>>;

const createMockRepository = (): MockRepository => ({
    findOne: jest.fn(),
    count: jest.fn(),
    create: jest.fn((data) => ({ ...data })),
    save: jest.fn(async (entity) => entity),
});

describe('StudyPlanService', () => {
    let service: StudyPlanService;
    let studyPlanRepository: MockRepository;
    let testAttemptRepository: MockRepository;

    beforeEach(async () => {
        studyPlanRepository = createMockRepository();
        testAttemptRepository = createMockRepository();
        testAttemptRepository.count!.mockResolvedValue(1);

        const module: TestingModule = await Test.createTestingModule({
            providers: [StudyPlanService, { provide: getRepositoryToken(StudyPlan), useValue: studyPlanRepository }, { provide: getRepositoryToken(TestAttempt), useValue: testAttemptRepository }],
        }).compile();

        service = module.get(StudyPlanService);
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    describe('getTestDates', () => {
        it('excludes dates before today and keeps today and future dates', () => {
            jest.useFakeTimers().setSystemTime(new Date('2026-09-12T12:00:00Z'));

            const result = service.getTestDates();

            expect(result).toEqual(['2026-09-12', '2026-10-03', '2026-11-07', '2026-12-05', '2027-03-06', '2027-05-01', '2027-06-05']);
        });
    });

    describe('getOne', () => {
        it('returns null when the user has no study plan', async () => {
            studyPlanRepository.findOne!.mockResolvedValue(null);

            const result = await service.getOne('user-1');

            expect(result).toBeNull();
        });

        it("returns the user's study plan", async () => {
            studyPlanRepository.findOne!.mockResolvedValue({
                userId: 'user-1',
                goalScore: 1400,
                prepStartDate: '2026-01-01',
                testDate: '2026-09-12',
            });

            const result = await service.getOne('user-1');

            expect(result).toEqual({ goalScore: 1400, prepStartDate: '2026-01-01', testDate: '2026-09-12' });
        });
    });

    describe('upsert', () => {
        beforeEach(() => {
            jest.useFakeTimers().setSystemTime(new Date('2026-01-01T12:00:00Z'));
        });

        it('creates a new study plan when none exists', async () => {
            studyPlanRepository.findOne!.mockResolvedValue(null);

            const result = await service.upsert('user-1', {
                goalScore: 1200,
                prepStartDate: '2026-01-01',
                testDate: '2026-09-12',
            });

            expect(studyPlanRepository.create).toHaveBeenCalledWith({ userId: 'user-1' });
            expect(studyPlanRepository.save).toHaveBeenCalled();
            expect(result).toEqual({ goalScore: 1200, prepStartDate: '2026-01-01', testDate: '2026-09-12' });
        });

        it('rejects new plan before diagnostic is taken', async () => {
            studyPlanRepository.findOne!.mockResolvedValue(null);
            testAttemptRepository.count!.mockResolvedValue(0);

            await expect(service.upsert('user-1', { goalScore: 1200, prepStartDate: '2026-01-01', testDate: '2026-09-12' })).rejects.toBeInstanceOf(ForbiddenException);
            expect(testAttemptRepository.count).toHaveBeenCalledWith({ where: { userId: 'user-1', completedAt: expect.anything(), test: { type: TestType.DIAGNOSTIC } } });
            expect(studyPlanRepository.save).not.toHaveBeenCalled();
        });

        it('overwrites an existing study plan', async () => {
            studyPlanRepository.findOne!.mockResolvedValue({
                userId: 'user-1',
                goalScore: 1000,
                prepStartDate: '2025-06-01',
                testDate: '2026-08-22',
            });

            const result = await service.upsert('user-1', {
                goalScore: 1500,
                prepStartDate: '2026-01-01',
                testDate: '2026-12-05',
            });

            expect(studyPlanRepository.create).not.toHaveBeenCalled();
            expect(testAttemptRepository.count).not.toHaveBeenCalled();
            expect(result).toEqual({ goalScore: 1500, prepStartDate: '2026-01-01', testDate: '2026-12-05' });
        });

        it('rejects new plan starting in past', async () => {
            studyPlanRepository.findOne!.mockResolvedValue(null);

            await expect(service.upsert('user-1', { goalScore: 1200, prepStartDate: '2025-12-31', testDate: '2026-09-12' })).rejects.toBeInstanceOf(BadRequestException);
            expect(studyPlanRepository.save).not.toHaveBeenCalled();
        });

        it('keeps past start date of started plan', async () => {
            studyPlanRepository.findOne!.mockResolvedValue({ userId: 'user-1', goalScore: 1000, prepStartDate: '2025-06-01', testDate: '2026-08-22' });

            const result = await service.upsert('user-1', { goalScore: 1500, prepStartDate: '2025-06-01', testDate: '2026-08-22' });

            expect(result).toEqual({ goalScore: 1500, prepStartDate: '2025-06-01', testDate: '2026-08-22' });
        });

        it('rejects changing start date to past', async () => {
            studyPlanRepository.findOne!.mockResolvedValue({ userId: 'user-1', goalScore: 1000, prepStartDate: '2025-06-01', testDate: '2026-08-22' });

            await expect(service.upsert('user-1', { goalScore: 1000, prepStartDate: '2025-07-01', testDate: '2026-08-22' })).rejects.toBeInstanceOf(BadRequestException);
            expect(studyPlanRepository.save).not.toHaveBeenCalled();
        });

        it('rejects passed test date even when start date is unchanged', async () => {
            studyPlanRepository.findOne!.mockResolvedValue({ userId: 'user-1', goalScore: 1000, prepStartDate: '2025-06-01', testDate: '2025-08-23' });

            await expect(service.upsert('user-1', { goalScore: 1200, prepStartDate: '2025-06-01', testDate: '2025-08-23' })).rejects.toBeInstanceOf(BadRequestException);
            expect(studyPlanRepository.save).not.toHaveBeenCalled();
        });

        it('rejects start date after test date', async () => {
            studyPlanRepository.findOne!.mockResolvedValue(null);

            await expect(service.upsert('user-1', { goalScore: 1200, prepStartDate: '2026-09-13', testDate: '2026-09-12' })).rejects.toBeInstanceOf(BadRequestException);
            expect(studyPlanRepository.save).not.toHaveBeenCalled();
        });
    });
});
