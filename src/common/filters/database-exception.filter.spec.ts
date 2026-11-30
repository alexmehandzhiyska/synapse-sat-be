import { ArgumentsHost, BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { EntityNotFoundError, QueryFailedError } from 'typeorm';

import { DatabaseExceptionFilter } from './database-exception.filter';

const host = {} as ArgumentsHost;

const buildQueryError = (driverError: { code: string; detail?: string; constraint?: string }) =>
    new QueryFailedError('query', [], Object.assign(new Error('Driver error'), driverError));

describe('DatabaseExceptionFilter', () => {
    let filter: DatabaseExceptionFilter;
    let baseCatch: jest.SpyInstance;

    const getHandledException = () => baseCatch.mock.calls[0][0] as HttpException;

    beforeEach(() => {
        filter = new DatabaseExceptionFilter();
        baseCatch = jest.spyOn(BaseExceptionFilter.prototype, 'catch').mockImplementation(() => undefined);
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('maps missing entity to 404', () => {
        filter.catch(new EntityNotFoundError('PracticeTest', { id: 'test-1' }), host);

        expect(getHandledException()).toBeInstanceOf(NotFoundException);
    });

    it('maps malformed value to 400', () => {
        filter.catch(buildQueryError({ code: '22P02' }), host);

        expect(getHandledException()).toBeInstanceOf(BadRequestException);
    });

    it('maps missing required field to 400', () => {
        filter.catch(buildQueryError({ code: '23502' }), host);

        expect(getHandledException()).toBeInstanceOf(BadRequestException);
    });

    it('maps reference to missing record to 404', () => {
        filter.catch(buildQueryError({ code: '23503', detail: 'Key (module_id)=(module-1) is not present in table "modules".' }), host);

        expect(getHandledException()).toBeInstanceOf(NotFoundException);
    });

    it('maps deleting referenced record to 409', () => {
        filter.catch(buildQueryError({ code: '23503', detail: 'Key (id)=(test-1) is still referenced from table "sections".' }), host);

        expect(getHandledException()).toBeInstanceOf(ConflictException);
    });

    it('maps duplicate to 409', () => {
        filter.catch(buildQueryError({ code: '23505' }), host);

        expect(getHandledException()).toBeInstanceOf(ConflictException);
    });

    it('maps known check constraint to its message', () => {
        filter.catch(buildQueryError({ code: '23514', constraint: 'ck_domain_matches_section' }), host);

        expect(getHandledException()).toBeInstanceOf(BadRequestException);
        expect(getHandledException().message).toBe("The question's domain doesn't belong to its section.");
    });

    it('maps unknown check constraint to generic 400', () => {
        filter.catch(buildQueryError({ code: '23514', constraint: 'ck_other' }), host);

        expect(getHandledException().message).toBe('The request contains invalid data.');
    });

    it('passes unmapped database error through unchanged', () => {
        const error = buildQueryError({ code: '40001' });

        filter.catch(error, host);

        expect(baseCatch).toHaveBeenCalledWith(error, host);
    });
});
