import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { TestAttempt } from '../test-attempt/entities/test-attempt.entity';
import { StudyPlan } from './entities/study-plan.entity';
import { StudyPlanController } from './study-plan.controller';
import { StudyPlanService } from './study-plan.service';

@Module({
    imports: [TypeOrmModule.forFeature([StudyPlan, TestAttempt])],
    controllers: [StudyPlanController],
    providers: [StudyPlanService],
    exports: [StudyPlanService],
})
export class StudyPlanModule {}
