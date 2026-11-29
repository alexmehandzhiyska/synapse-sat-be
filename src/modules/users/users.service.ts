import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User, UserRole } from '../auth/entities/user.entity';
import { UpdateUserDto } from './dto/update-user.dto';

@Injectable()
export class UsersService {
    constructor(
        @InjectRepository(User) private readonly usersRepository: Repository<User>,
    ) { }

    async findAll() {
        const users = await this.usersRepository.find({ order: { createdAt: 'DESC' } });

        return users.map((user) => this.toUserResponse(user));
    }

    async update(id: string, updateUserDto: UpdateUserDto, currentUserId: string) {
        const user = await this.getById(id);

        // Admins can't change their own role because it could lock them out
        if (id === currentUserId && updateUserDto.role !== user.role) {
            throw new ForbiddenException('You cannot change your own role.');
        }

        if (this.isActiveAdmin(user) && updateUserDto.role !== UserRole.ADMIN) {
            await this.assertAnotherActiveAdminExists();
        }

        user.firstName = updateUserDto.firstName;
        user.lastName = updateUserDto.lastName;
        user.country = updateUserDto.country;
        user.city = updateUserDto.city;
        user.school = updateUserDto.school;
        user.role = updateUserDto.role;
        await this.usersRepository.save(user);

        return this.toUserResponse(user);
    }

    async deactivate(id: string, currentUserId: string) {
        if (id === currentUserId) {
            throw new ForbiddenException('You cannot deactivate your own account.');
        }

        const user = await this.getById(id);

        if (this.isActiveAdmin(user)) {
            await this.assertAnotherActiveAdminExists();
        }

        user.isActive = false;
        await this.usersRepository.save(user);

        return this.toUserResponse(user);
    }

    async activate(id: string) {
        const user = await this.getById(id);

        user.isActive = true;
        await this.usersRepository.save(user);

        return this.toUserResponse(user);
    }

    private async getById(id: string): Promise<User> {
        const user = await this.usersRepository.findOne({ where: { id } });

        if (!user) {
            throw new NotFoundException(`User ${id} not found.`);
        }

        return user;
    }

    private isActiveAdmin(user: User): boolean {
        return user.role === UserRole.ADMIN && user.isActive;
    }

    // Guards against two admins demoting or deactivating each other at the same time
    private async assertAnotherActiveAdminExists(): Promise<void> {
        const activeAdminCount = await this.usersRepository.count({
            where: { role: UserRole.ADMIN, isActive: true },
        });

        if (activeAdminCount <= 1) {
            throw new BadRequestException('There must be at least one active administrator.');
        }
    }

    private toUserResponse(user: User) {
        return {
            id: user.id,
            firstName: user.firstName,
            lastName: user.lastName,
            email: user.email,
            role: user.role,
            country: user.country,
            city: user.city,
            school: user.school,
            isActive: user.isActive,
        };
    }
}