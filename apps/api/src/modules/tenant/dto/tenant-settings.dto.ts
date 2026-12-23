import { OmitType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/** Se puede omitir, pero `null` no equivale a omitir: se rechaza. */
export const WhenProvided = () => ValidateIf((_object, value: unknown) => value !== undefined);

/** Valor sin la conversión implícita del pipe global, que daría `Boolean('') === false`. */
const rawValue = ({ obj, key }: { obj: Record<string, unknown>; key: string }): unknown => obj[key];

export class TenantFeaturesDto {
  @WhenProvided()
  @Transform(rawValue)
  @IsBoolean()
  billing?: boolean;

  @WhenProvided()
  @Transform(rawValue)
  @IsBoolean()
  mfa_required_all?: boolean;
}

export class UpdateTenantSettingsDto {
  @WhenProvided()
  @IsString()
  @MaxLength(50)
  timezone?: string;

  @WhenProvided()
  @IsString()
  @Matches(/^[A-Z]{3}$/, {
    message: 'currency debe estar en formato ISO 4217 (3 letras mayúsculas).',
  })
  currency?: string;

  @WhenProvided()
  @IsString()
  @MaxLength(10)
  language?: string;

  @WhenProvided()
  @IsString()
  @Matches(/^[A-Z]{2}$/, {
    message: 'country debe estar en formato ISO 3166-1 alpha-2.',
  })
  country?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  maxSubscribers?: number | null;

  @WhenProvided()
  @IsInt()
  @Min(1)
  @Max(10000)
  fiberInstallationThresholdMeters?: number;

  @WhenProvided()
  @IsObject()
  @ValidateNested()
  @Type(() => TenantFeaturesDto)
  features?: TenantFeaturesDto;
}

/** `settings` de `PATCH /tenants/:id`: el cupo de suscriptores es un campo propio de la empresa. */
export class PatchTenantSettingsDto extends OmitType(UpdateTenantSettingsDto, [
  'maxSubscribers',
] as const) {}

export class TenantSettingsResponseDto {
  tenantId: string;
  timezone: string;
  currency: string;
  language: string;
  country: string;
  maxSubscribers: number | null;
  fiberInstallationThresholdMeters: number;
  features: {
    billing: boolean;
    mfa_required_all: boolean;
  };
}

/**
 * Schema de settings para crear un tenant.
 * Validado como DTO anidado dentro de CreateTenantDto.
 */
export class CreateTenantSettingsDto {
  @IsOptional()
  @IsString()
  @MaxLength(50)
  timezone?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/, {
    message: 'currency debe estar en formato ISO 4217 (3 letras mayúsculas).',
  })
  currency?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  language?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{2}$/, {
    message: 'country debe estar en formato ISO 3166-1 alpha-2.',
  })
  country?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => TenantFeaturesDto)
  features?: TenantFeaturesDto;
}
