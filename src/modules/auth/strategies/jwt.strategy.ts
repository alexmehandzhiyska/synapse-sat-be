import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { InjectRepository } from '@nestjs/typeorm';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { Repository } from 'typeorm';

import { RequestUser } from '../interfaces/authenticated-request.interface';
import { User, UserRole } from '../entities/user.entity';

export interface JwtPayload {
    sub: string;
    email: string;
    role: UserRole;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
    constructor(
        @InjectRepository(User)
        private readonly userRepository: Repository<User>,
    ) {
        super({
            jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
            ignoreExpiration: false,
            secretOrKey: process.env.JWT_ACCESS_SECRET,
        });
    }

    // Read the user on every request so deactivations and role changes apply right away
    async validate(payload: JwtPayload): Promise<RequestUser> {
        const user = await this.userRepository.findOne({
            where: { id: payload.sub },
            select: { id: true, email: true, role: true, isActive: true },
        });

        if (!user?.isActive) {
            throw new UnauthorizedException('This account has been deactivated.');
        }

        return { userId: user.id, email: user.email, role: user.role };
    }
}
