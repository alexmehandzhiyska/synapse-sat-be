import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUniquePositionToLessons1787760000000 implements MigrationInterface {
    name = 'AddUniquePositionToLessons1787760000000';

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "lessons" ADD CONSTRAINT "UQ_lessons_domain_position" UNIQUE ("domain", "position")`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`ALTER TABLE "lessons" DROP CONSTRAINT "UQ_lessons_domain_position"`);
    }
}
