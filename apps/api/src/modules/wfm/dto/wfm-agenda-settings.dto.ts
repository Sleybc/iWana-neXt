import { ApiProperty } from '@nestjs/swagger';
import type { WfmAgendaSettings } from '@iwana/shared';

export class WfmAgendaSettingsDto implements WfmAgendaSettings {
  @ApiProperty({
    description: 'Zona horaria IANA de la empresa; la Agenda pinta y guarda en ella.',
    example: 'America/Bogota',
  })
  timezone: string;
}
