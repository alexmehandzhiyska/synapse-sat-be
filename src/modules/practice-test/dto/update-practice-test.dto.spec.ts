import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';

import { UpdatePracticeTestDto } from './update-practice-test.dto';

async function validatePayload(payload: Record<string, unknown>) {
    return validate(plainToInstance(UpdatePracticeTestDto, payload));
}

describe('UpdatePracticeTestDto', () => {
    it('passes with title', async () => {
        await expect(validatePayload({ title: 'Title' })).resolves.toHaveLength(0);
    });

    it('rejects empty title', async () => {
        await expect(validatePayload({ title: '' })).resolves.not.toHaveLength(0);
    });

    it('rejects missing title', async () => {
        await expect(validatePayload({})).resolves.not.toHaveLength(0);
    });

    it('rejects title longer than 200 characters', async () => {
        await expect(validatePayload({ title: 'a'.repeat(201) })).resolves.not.toHaveLength(0);
    });
});
