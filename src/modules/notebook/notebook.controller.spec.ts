import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Test, TestingModule } from '@nestjs/testing';

import { UserRole } from '../auth/entities/user.entity';
import { StudentGuard } from '../auth/guards/student.guard';
import { AuthenticatedRequest } from '../auth/interfaces/authenticated-request.interface';

import { NotebookController } from './notebook.controller';
import { NotebookService } from './notebook.service';

const request = {
    user: { userId: 'user-1', email: 'pencho@test.com', role: UserRole.STUDENT },
} as AuthenticatedRequest;

describe('NotebookController', () => {
    let controller: NotebookController;
    let notebookService: Record<'getAll' | 'create' | 'update' | 'delete', jest.Mock>;

    beforeEach(async () => {
        notebookService = {
            getAll: jest.fn().mockResolvedValue('get-all-result'),
            create: jest.fn().mockResolvedValue('create-result'),
            update: jest.fn().mockResolvedValue('update-result'),
            delete: jest.fn().mockResolvedValue('delete-result'),
        };

        const module: TestingModule = await Test.createTestingModule({
            controllers: [NotebookController],
            providers: [{ provide: NotebookService, useValue: notebookService }],
        }).compile();

        controller = module.get(NotebookController);
    });

    describe('getAll', () => {
        it('returns the entries of the authenticated user', async () => {
            const result = await controller.getAll(request);

            expect(notebookService.getAll).toHaveBeenCalledWith('user-1');
            expect(result).toBe('get-all-result');
        });
    });

    describe('create', () => {
        it('creates an entry for the authenticated user', async () => {
            const dto = { questionId: '7c9e6679-7425-40de-944b-e07fc1f90ae7', what: 'what', why: 'why', how: 'how' };
            const result = await controller.create(dto, request);

            expect(notebookService.create).toHaveBeenCalledWith('user-1', dto);
            expect(result).toBe('create-result');
        });
    });

    describe('update', () => {
        it('updates the entry of the authenticated user', async () => {
            const dto = { what: 'what', why: 'why', how: 'how' };
            const result = await controller.update('entry-1', dto, request);

            expect(notebookService.update).toHaveBeenCalledWith('user-1', 'entry-1', dto);
            expect(result).toBe('update-result');
        });
    });

    describe('delete', () => {
        it('removes the entry of the authenticated user', async () => {
            const result = await controller.delete('entry-1', request);

            expect(notebookService.delete).toHaveBeenCalledWith('user-1', 'entry-1');
            expect(result).toBe('delete-result');
        });
    });

    describe('guards', () => {
        it('restricts every route to students', () => {
            expect(Reflect.getMetadata(GUARDS_METADATA, NotebookController)).toEqual([StudentGuard]);
        });
    });
});
