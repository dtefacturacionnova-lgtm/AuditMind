import { BadRequestException, type ValidationError } from '@nestjs/common';

/** Mensajes de validación en español. Los que un DTO define con `message:` se respetan; solo se traducen los de class-validator. */

const number = (text: string) => text.match(/-?\d+(\.\d+)?/)?.[0] ?? '';

const BY_RULE: Record<string, (original: string) => string> = {
  isString: () => 'debe ser texto',
  isInt: () => 'debe ser un número entero',
  isNumber: () => 'debe ser un número',
  isBoolean: () => 'debe ser sí o no',
  isArray: () => 'debe ser una lista',
  isDateString: () => 'debe ser una fecha válida',
  isEmail: () => 'debe ser un correo válido',
  isUrl: () => 'debe ser una dirección web válida',
  isHexColor: () => 'debe ser un color válido',
  isEnum: () => 'tiene un valor que no se permite',
  isIn: () => 'tiene un valor que no se permite',
  isNotEmpty: () => 'es obligatorio',
  arrayNotEmpty: () => 'necesita al menos un elemento',
  arrayUnique: () => 'tiene elementos repetidos',
  matches: () => 'no tiene el formato correcto',
  min: (o) => `debe ser al menos ${number(o)}`,
  max: (o) => `no puede ser mayor que ${number(o)}`,
  minLength: (o) => `debe tener al menos ${number(o)} caracteres`,
  maxLength: (o) => `no puede pasar de ${number(o)} caracteres`,
  isLength: (o) => (/longer/.test(o) ? `debe tener al menos ${number(o)} caracteres` : `no puede pasar de ${number(o)} caracteres`),
  arrayMinSize: (o) => `necesita al menos ${number(o)} elementos`,
  arrayMaxSize: (o) => `no puede tener más de ${number(o)} elementos`,
  whitelistValidation: () => 'no se acepta aquí',
};

const DEFAULT_TEXT = /\b(must|should|contains|is not|are not)\b/;

function describe(error: ValidationError, parent: string): string[] {
  const field = parent ? `${parent}.${error.property}` : error.property;
  const nested = (error.children ?? []).flatMap((child) => describe(child, field));
  const rules = Object.entries(error.constraints ?? {});
  if (rules.length === 0) return nested;
  const custom = rules.filter(([, text]) => !DEFAULT_TEXT.test(text)).map(([, text]) => text);
  if (custom.length > 0) return [...custom, ...nested];
  if (error.value === undefined && !error.constraints?.whitelistValidation) return [`«${field}» es obligatorio`, ...nested];
  // Una sola razón por campo: «texto, de al menos 3, que no pase de 200» no ayuda a quien mandó un número
  const [rule, text] = rules.find(([name]) => name.startsWith('is')) ?? rules[0];
  const original = text.replace(error.property, ''); // un número en el nombre del campo no es el límite
  return [`«${field}» ${BY_RULE[rule]?.(original) ?? 'no es válido'}`, ...nested];
}

export function validationException(errors: ValidationError[]): BadRequestException {
  return new BadRequestException(errors.flatMap((e) => describe(e, '')));
}
