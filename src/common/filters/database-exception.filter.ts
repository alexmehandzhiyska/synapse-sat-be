import {
    ArgumentsHost,
    BadRequestException,
    Catch,
    ConflictException,
    HttpException,
    NotFoundException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { EntityNotFoundError, QueryFailedError } from 'typeorm';

// Postgres error codes
const INVALID_TEXT_REPRESENTATION = '22P02';
const NOT_NULL_VIOLATION = '23502';
const FOREIGN_KEY_VIOLATION = '23503';
const UNIQUE_VIOLATION = '23505';
const CHECK_VIOLATION = '23514';

const CHECK_CONSTRAINT_MESSAGES: Record<string, string> = {
    ck_domain_matches_section: "The question's domain doesn't belong to its section.",
};

interface PostgresError {
    code?: string;
    detail?: string;
    constraint?: string;
}

@Catch(QueryFailedError, EntityNotFoundError)
export class DatabaseExceptionFilter extends BaseExceptionFilter {
    catch(exception: QueryFailedError | EntityNotFoundError, host: ArgumentsHost) {
        super.catch(this.toHttpException(exception) ?? exception, host);
    }

    private toHttpException(exception: QueryFailedError | EntityNotFoundError): HttpException | null {
        if (exception instanceof EntityNotFoundError) {
            return new NotFoundException('Record not found.');
        }

        const { code, detail, constraint } = exception.driverError as PostgresError;

        switch (code) {
            case INVALID_TEXT_REPRESENTATION:
                return new BadRequestException('Invalid ID or value.');
            case NOT_NULL_VIOLATION:
                return new BadRequestException('A required field is missing.');
            case FOREIGN_KEY_VIOLATION:
                return detail?.includes('is still referenced')
                    ? new ConflictException("This record is still in use and can't be removed.")
                    : new NotFoundException("A referenced record doesn't exist.");
            case UNIQUE_VIOLATION:
                return new ConflictException('This record already exists.');
            case CHECK_VIOLATION:
                return new BadRequestException(
                    (constraint && CHECK_CONSTRAINT_MESSAGES[constraint]) ?? 'The request contains invalid data.',
                );
            default:
                return null;
        }
    }
}