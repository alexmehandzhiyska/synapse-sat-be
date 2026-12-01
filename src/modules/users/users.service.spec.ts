import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { User, UserRole } from '../auth/entities/user.entity';

import { UsersService } from './users.service';

type MockRepository = Partial<Record<keyof Repository<any>, jest.Mock>>;

const createMockRepository = (): MockRepository => ({
    find: jest.fn(),
    findOne: jest.fn(),
    count: jest.fn(),
    save: jest.fn(async (entity) => entity),
});

const buildUser = (overrides: Partial<User> = {}): User =>
    ({
        id: 'user-1',
        firstName: 'Pencho',
        lastName: 'Dimitrov',
        email: 'pencho@test.com',
        role: UserRole.STUDENT,
        country: 'Bulgaria',
        city: 'Sofia',
        school: 'Sofia High School',
        isActive: true,
        ...overrides,
    }) as User;

const studentDto = { firstName: 'Mincho', lastName: 'Ivanov', role: UserRole.STUDENT };
const adminDto = { ...studentDto, role: UserRole.ADMIN };

describe('UsersService', () => {
    let service: UsersService;
    let usersRepository: MockRepository;

    beforeEach(async () => {
        usersRepository = createMockRepository();

        const module: TestingModule = await Test.createTestingModule({
            providers: [UsersService, { provide: getRepositoryToken(User), useValue: usersRepository }],
        }).compile();

        service = module.get(UsersService);
    });

    describe('findAll', () => {
        it('returns all users ordered by creation date, shaped as user responses', async () => {
            usersRepository.find!.mockResolvedValue([buildUser()]);

            const result = await service.findAll();

            expect(usersRepository.find).toHaveBeenCalledWith({ order: { createdAt: 'DESC' } });
            expect(result).toEqual([
                {
                    id: 'user-1',
                    firstName: 'Pencho',
                    lastName: 'Dimitrov',
                    email: 'pencho@test.com',
                    role: UserRole.STUDENT,
                    country: 'Bulgaria',
                    city: 'Sofia',
                    school: 'Sofia High School',
                    isActive: true,
                },
            ]);
        });
    });

    describe('update', () => {
        it('throws NotFoundException when user does not exist', async () => {
            usersRepository.findOne!.mockResolvedValue(null);

            await expect(service.update('missing-id', studentDto, 'admin-1')).rejects.toBeInstanceOf(NotFoundException);
        });

        it('forbids changing own role', async () => {
            usersRepository.findOne!.mockResolvedValue(buildUser({ id: 'admin-1', role: UserRole.ADMIN }));

            await expect(service.update('admin-1', studentDto, 'admin-1')).rejects.toBeInstanceOf(ForbiddenException);
            expect(usersRepository.save).not.toHaveBeenCalled();
        });

        it('updates own details when role stays same', async () => {
            usersRepository.findOne!.mockResolvedValue(buildUser({ id: 'admin-1', role: UserRole.ADMIN }));

            const result = await service.update('admin-1', adminDto, 'admin-1');

            expect(usersRepository.count).not.toHaveBeenCalled();
            expect(result).toMatchObject({ firstName: 'Mincho', lastName: 'Ivanov', role: UserRole.ADMIN });
        });

        it('rejects demoting last active admin', async () => {
            usersRepository.findOne!.mockResolvedValue(buildUser({ role: UserRole.ADMIN }));
            usersRepository.count!.mockResolvedValue(1);

            await expect(service.update('user-1', studentDto, 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
            expect(usersRepository.count).toHaveBeenCalledWith({ where: { role: UserRole.ADMIN, isActive: true } });
            expect(usersRepository.save).not.toHaveBeenCalled();
        });

        it('demotes admin when another active admin exists', async () => {
            usersRepository.findOne!.mockResolvedValue(buildUser({ role: UserRole.ADMIN }));
            usersRepository.count!.mockResolvedValue(2);

            const result = await service.update('user-1', studentDto, 'admin-1');

            expect(result).toMatchObject({ role: UserRole.STUDENT });
        });

        it('demotes deactivated admin without counting admins', async () => {
            usersRepository.findOne!.mockResolvedValue(buildUser({ role: UserRole.ADMIN, isActive: false }));

            const result = await service.update('user-1', studentDto, 'admin-1');

            expect(usersRepository.count).not.toHaveBeenCalled();
            expect(result).toMatchObject({ role: UserRole.STUDENT });
        });

        it('promotes user to admin', async () => {
            usersRepository.findOne!.mockResolvedValue(buildUser());

            const result = await service.update('user-1', adminDto, 'admin-1');

            expect(usersRepository.count).not.toHaveBeenCalled();
            expect(result).toMatchObject({ role: UserRole.ADMIN });
        });

        it('updates editable fields', async () => {
            usersRepository.findOne!.mockResolvedValue(buildUser());

            const result = await service.update(
                'user-1',
                {
                    firstName: 'Marina',
                    lastName: 'Martinova',
                    country: 'Bulgaria',
                    city: 'Plovdiv',
                    school: 'Plovdiv High School',
                    role: UserRole.TEACHER,
                },
                'admin-1',
            );

            expect(usersRepository.save).toHaveBeenCalled();
            expect(result).toMatchObject({
                firstName: 'Marina',
                lastName: 'Martinova',
                city: 'Plovdiv',
                school: 'Plovdiv High School',
                role: UserRole.TEACHER,
            });
        });
    });

    describe('deactivate', () => {
        it('forbids deactivating own account', async () => {
            await expect(service.deactivate('admin-1', 'admin-1')).rejects.toBeInstanceOf(ForbiddenException);
            expect(usersRepository.findOne).not.toHaveBeenCalled();
        });

        it('throws NotFoundException when user does not exist', async () => {
            usersRepository.findOne!.mockResolvedValue(null);

            await expect(service.deactivate('missing-id', 'admin-1')).rejects.toBeInstanceOf(NotFoundException);
        });

        it('rejects deactivating last active admin', async () => {
            usersRepository.findOne!.mockResolvedValue(buildUser({ role: UserRole.ADMIN }));
            usersRepository.count!.mockResolvedValue(1);

            await expect(service.deactivate('user-1', 'admin-1')).rejects.toBeInstanceOf(BadRequestException);
            expect(usersRepository.save).not.toHaveBeenCalled();
        });

        it('deactivates admin when another active admin exists', async () => {
            usersRepository.findOne!.mockResolvedValue(buildUser({ role: UserRole.ADMIN }));
            usersRepository.count!.mockResolvedValue(2);

            const result = await service.deactivate('user-1', 'admin-1');

            expect(result).toMatchObject({ isActive: false });
        });

        it('deactivates non-admin user without counting admins', async () => {
            usersRepository.findOne!.mockResolvedValue(buildUser());

            const result = await service.deactivate('user-1', 'admin-1');

            expect(usersRepository.count).not.toHaveBeenCalled();
            expect(usersRepository.save).toHaveBeenCalled();
            expect(result).toMatchObject({ isActive: false });
        });
    });

    describe('activate', () => {
        it('throws NotFoundException when user does not exist', async () => {
            usersRepository.findOne!.mockResolvedValue(null);

            await expect(service.activate('missing-id')).rejects.toBeInstanceOf(NotFoundException);
        });

        it('activates user', async () => {
            usersRepository.findOne!.mockResolvedValue(buildUser({ role: UserRole.ADMIN, isActive: false }));

            const result = await service.activate('user-1');

            expect(usersRepository.save).toHaveBeenCalled();
            expect(result).toMatchObject({ isActive: true });
        });
    });
});
