import { BadRequestException } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';
import { WFM_CALENDAR_CLOSURES_MAX_DAYS, type WfmCalendarClosuresResponse } from '@iwana/shared';

const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/;

export class ListCalendarClosuresQueryDto {
  @ApiProperty({
    description: 'Primera fecha civil de la empresa (AAAA-MM-DD).',
    example: '2026-12-01',
  })
  @Matches(CIVIL_DATE, { message: 'from debe usar el formato AAAA-MM-DD.' })
  from!: string;

  @ApiProperty({
    description: `Última fecha civil (AAAA-MM-DD), no anterior a from; el rango admite como máximo ${WFM_CALENDAR_CLOSURES_MAX_DAYS} días contando ambos extremos.`,
    example: '2027-01-11',
  })
  @Matches(CIVIL_DATE, { message: 'to debe usar el formato AAAA-MM-DD.' })
  to!: string;

  @ApiPropertyOptional({
    description: 'Sede: además de los cierres de toda la empresa, incluye los de esa sede.',
  })
  @IsOptional()
  @IsUUID('4', { message: 'organizationSiteId debe ser un UUID válido.' })
  organizationSiteId?: string;
}

export class WfmCalendarClosureDto {
  @ApiProperty({ example: '2026-12-25' })
  date!: string;

  @ApiProperty({ example: 'Navidad' })
  name!: string;
}

export class WfmCalendarClosuresResponseDto implements WfmCalendarClosuresResponse {
  @ApiProperty({
    type: [WfmCalendarClosureDto],
    description: 'Una fila por fecha con cierre, en orden; las aperturas extraordinarias no salen.',
  })
  data!: WfmCalendarClosureDto[];
}

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

const isRealCivilDate = (value: string): boolean => {
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

const isInSupportedYears = (value: string): boolean => {
  const year = Number(value.slice(0, 4));
  return year >= MIN_YEAR && year <= MAX_YEAR;
};

/** 400 si las fechas no existen, `from > to` o el rango pasa del tope. Devuelve los días del rango. */
export function assertCalendarClosuresRange(from: string, to: string): number {
  if (!isRealCivilDate(from) || !isRealCivilDate(to)) {
    throw new BadRequestException('from y to deben ser fechas reales con formato AAAA-MM-DD.');
  }
  if (!isInSupportedYears(from) || !isInSupportedYears(to)) {
    throw new BadRequestException(
      `Las fechas deben estar entre los años ${MIN_YEAR} y ${MAX_YEAR}.`,
    );
  }
  if (from > to) {
    throw new BadRequestException('from no puede ser posterior a to.');
  }
  const days =
    Math.round(
      (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000,
    ) + 1;
  if (days > WFM_CALENDAR_CLOSURES_MAX_DAYS) {
    throw new BadRequestException(
      `El rango admite como máximo ${WFM_CALENDAR_CLOSURES_MAX_DAYS} días.`,
    );
  }
  return days;
}
