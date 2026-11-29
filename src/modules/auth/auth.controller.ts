import { Body, Controller, Get, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { VerifyResetCodeDto } from './dto/verify-reset-code.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateProfileDto } from './dto/update-profile.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { AuthenticatedRequest } from './interfaces/authenticated-request.interface';

const ONE_MINUTE = 60 * 1000;
const FIFTEEN_MINUTES = 15 * ONE_MINUTE;

@Controller('auth')
export class AuthController {
    constructor(private readonly authService: AuthService) { }

    @Post('register')
    @Throttle({ default: { limit: 10, ttl: FIFTEEN_MINUTES } })
    register(@Body() registerDto: RegisterDto) {
        return this.authService.register(registerDto);
    }

    @Post('login')
    @Throttle({ default: { limit: 10, ttl: ONE_MINUTE } })
    login(@Body() loginDto: LoginDto) {
        return this.authService.login(loginDto);
    }

    @Post('forgot-password')
    @Throttle({ default: { limit: 3, ttl: FIFTEEN_MINUTES } })
    forgotPassword(@Body() forgotPasswordDto: ForgotPasswordDto) {
        return this.authService.forgotPassword(forgotPasswordDto);
    }

    @Post('verify-reset-code')
    @Throttle({ default: { limit: 5, ttl: FIFTEEN_MINUTES } })
    verifyResetCode(@Body() verifyResetCodeDto: VerifyResetCodeDto) {
        return this.authService.verifyResetCode(verifyResetCodeDto);
    }

    @Post('reset-password')
    @Throttle({ default: { limit: 5, ttl: FIFTEEN_MINUTES } })
    resetPassword(@Body() resetPasswordDto: ResetPasswordDto) {
        return this.authService.resetPassword(resetPasswordDto);
    }

    @Get('me')
    @UseGuards(JwtAuthGuard)
    getMe(@Req() req: AuthenticatedRequest) {
        return this.authService.getOne(req.user.userId);
    }

    @Patch('me')
    @UseGuards(JwtAuthGuard)
    update(@Body() updateProfileDto: UpdateProfileDto, @Req() req: AuthenticatedRequest) {
        return this.authService.update(req.user.userId, updateProfileDto);
    }
}