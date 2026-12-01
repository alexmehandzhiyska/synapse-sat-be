import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class UpdatePracticeTestDto {
    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    title: string;
}
