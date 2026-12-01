import { ValidateBy, ValidationOptions } from 'class-validator';

export const HasOneCorrectAnswer = (validationOptions?: ValidationOptions) =>
    ValidateBy(
        {
            name: 'hasOneCorrectAnswer',
            validator: {
                validate: (choices: unknown) => Array.isArray(choices) && choices.filter((choice) => choice?.isCorrect === true).length === 1,
                defaultMessage: () => 'Exactly one answer choice must be marked correct.',
            },
        },
        validationOptions,
    );
