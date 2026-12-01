import { UnauthorizedException } from '@nestjs/common';
import { Repository } from 'typeorm';

import { JwtStrategy, JwtPayload } from './jwt.strategy';
import { User, UserRole } from '../entities/user.entity';

describe('JwtStrategy', () => {
    const payload: JwtPayload = { sub: 'user-1', email: 'pencho@test.com', role: UserRole.STUDENT };
    let userRepository: { findOne: jest.Mock };
    let strategy: JwtStrategy;

    beforeEach(() => {
        process.env.JWT_ACCESS_SECRET = 'test-secret';
        userRepository = { findOne: jest.fn() };
        strategy = new JwtStrategy(userRepository as unknown as Repository<User>);
    });

    it('maps current user to RequestUser', async () => {
        userRepository.findOne.mockResolvedValue({ id: 'user-1', email: 'pencho@test.com', role: UserRole.STUDENT, isActive: true });

        await expect(strategy.validate(payload)).resolves.toEqual({
            userId: 'user-1',
            email: 'pencho@test.com',
            role: UserRole.STUDENT,
        });
        expect(userRepository.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'user-1' } }));
    });

    it('uses current role instead of token role', async () => {
        userRepository.findOne.mockResolvedValue({ id: 'user-1', email: 'pencho@test.com', role: UserRole.TEACHER, isActive: true });

        await expect(strategy.validate(payload)).resolves.toMatchObject({ role: UserRole.TEACHER });
    });

    it('rejects deactivated user', async () => {
        userRepository.findOne.mockResolvedValue({ id: 'user-1', email: 'pencho@test.com', role: UserRole.STUDENT, isActive: false });

        await expect(strategy.validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
    });
});
