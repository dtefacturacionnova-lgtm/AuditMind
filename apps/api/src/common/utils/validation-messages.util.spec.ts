import { ValidationPipe, type BadRequestException } from '@nestjs/common';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsInt, IsNumber, IsOptional, IsString, Length, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { validationException } from './validation-messages.util';

enum Kind { A = 'A' }
class Line { @IsNumber() @Min(0) @Max(24) hours: number; }
class Dto {
  @IsString() @MinLength(3) @MaxLength(5) title: string;
  @IsOptional() @IsInt() year1?: number;
  @IsOptional() @Max(10) step2?: number;
  @IsOptional() @IsEnum(Kind) kind?: Kind;
  @IsOptional() @Length(3, 4) code?: string;
  @IsOptional() @IsString({ message: 'El motivo es obligatorio' }) reason?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(1) @ValidateNested({ each: true }) @Type(() => Line) lines?: Line[];
}

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true, exceptionFactory: validationException });
const messages = async (body: unknown): Promise<string[]> =>
  pipe.transform(body, { type: 'body', metatype: Dto }).then(
    () => [],
    (e: BadRequestException) => (e.getResponse() as { message: string[] }).message,
  );

describe('mensajes de validación', () => {
  it.each([
    [{}, ['«title» es obligatorio']],
    [{ title: 5 }, ['«title» debe ser texto']],
    [{ title: 'ab' }, ['«title» debe tener al menos 3 caracteres']],
    [{ title: 'abcdef' }, ['«title» no puede pasar de 5 caracteres']],
    [{ title: 'abc', year1: 1.5 }, ['«year1» debe ser un número entero']],
    [{ title: 'abc', step2: 11 }, ['«step2» no puede ser mayor que 10']],
    [{ title: 'abc', kind: 'Z' }, ['«kind» tiene un valor que no se permite']],
    [{ title: 'abc', code: 'x' }, ['«code» debe tener al menos 3 caracteres']],
    [{ title: 'abc', reason: 3 }, ['El motivo es obligatorio']],
    [{ title: 'abc', extra: 1 }, ['«extra» no se acepta aquí']],
    [{ title: 'abc', lines: [{ hours: 30 }] }, ['«lines.0.hours» no puede ser mayor que 24']],
    [{ title: 'abc', lines: [{ hours: 1 }, { hours: 2 }] }, ['«lines» no puede tener más de 1 elementos']],
    [{ title: 'abc' }, []],
  ])('%j', async (body, expected) => {
    expect(await messages(body)).toEqual(expected);
  });
});
