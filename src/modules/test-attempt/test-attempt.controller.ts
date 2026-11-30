import {
    Body,
    Controller,
    Get,
    HttpCode,
    Param,
    Post,
    Put,
    Req,
    UseGuards,
} from '@nestjs/common';

import { StudentGuard } from '../auth/guards/student.guard';
import { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';
import { CreateTestAttemptDto } from './dto/create-test-attempt.dto';
import { UpdateTimeRemainingDto } from './dto/update-time-remaining.dto';
import { UpsertAnswerDto } from './dto/upsert-answer.dto';
import { TestAttemptService } from './test-attempt.service';

@UseGuards(StudentGuard)
@Controller('test-attempts')
export class TestAttemptController {
    constructor(private readonly testAttemptService: TestAttemptService) { }

    @Get()
    getAllCompleted(@Req() req: AuthenticatedRequest) {
        return this.testAttemptService.getAllCompleted(req.user.userId);
    }

    @Get('unfinished-packets')
    getUnfinishedPackets(@Req() req: AuthenticatedRequest) {
        return this.testAttemptService.getUnfinishedPackets(req.user.userId);
    }

    @Get(':attemptId')
    getOne(@Param('attemptId') attemptId: string, @Req() req: AuthenticatedRequest) {
        return this.testAttemptService.getOne(attemptId, req.user.userId);
    }

    @Get(':attemptId/score')
    getScore(@Param('attemptId') attemptId: string, @Req() req: AuthenticatedRequest) {
        return this.testAttemptService.getScore(attemptId, req.user.userId);
    }

    @Get(':attemptId/score-distribution')
    getScoreDistribution(@Param('attemptId') attemptId: string, @Req() req: AuthenticatedRequest) {
        return this.testAttemptService.getScoreDistribution(attemptId, req.user.userId);
    }

    @Post()
    startOrResume(@Body() dto: CreateTestAttemptDto, @Req() req: AuthenticatedRequest) {
        return this.testAttemptService.startOrResume(dto.testId, req.user.userId);
    }

    @Put(':attemptId/answers/:questionId')
    @HttpCode(204)
    upsertAnswer(
        @Param('attemptId') attemptId: string,
        @Param('questionId') questionId: string,
        @Body() dto: UpsertAnswerDto,
        @Req() req: AuthenticatedRequest,
    ) {
        return this.testAttemptService.upsertAnswer(attemptId, questionId, dto, req.user.userId);
    }

    @Put(':attemptId/time-remaining')
    @HttpCode(204)
    updateTimeRemaining(
        @Param('attemptId') attemptId: string,
        @Body() dto: UpdateTimeRemainingDto,
        @Req() req: AuthenticatedRequest,
    ) {
        return this.testAttemptService.updateTimeRemaining(attemptId, dto, req.user.userId);
    }

    @Post(':attemptId/advance-module')
    advanceModule(@Param('attemptId') attemptId: string, @Req() req: AuthenticatedRequest) {
        return this.testAttemptService.advanceModule(attemptId, req.user.userId);
    }

    @Post(':attemptId/submit')
    submit(@Param('attemptId') attemptId: string, @Req() req: AuthenticatedRequest) {
        return this.testAttemptService.submit(attemptId, req.user.userId);
    }
}