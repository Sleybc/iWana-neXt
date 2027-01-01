// El controlador arrastra `otplib` (ESM) por sus guardias.
jest.mock('otplib', () => ({
  TOTP: class {},
  NobleCryptoPlugin: class {},
  ScureBase32Plugin: class {},
}));

import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { RouteParamtypes } from '@nestjs/common/enums/route-paramtypes.enum';
import { getMetadataArgsStorage } from 'typeorm';
import { SupportTicket, TicketComment } from '@iwana/db';
import type { TicketCommentAttachment } from '@iwana/shared';
import { AssuranceController } from '../../assurance/assurance.controller';
import {
  actor,
  answering,
  auditedMutations,
  auditedValue,
  ID,
  mark,
  MARK,
  mutationHandlers,
  routeMethod,
  skipsAudit,
} from './audited-controller';

/**
 * D16: ningún asiento de Soporte guarda el asunto (el de instalación lleva el nombre del cliente),
 * el texto de los comentarios ni el nombre de los adjuntos. Las mutaciones y las columnas salen de
 * los metadatos: una ruta o una columna nuevas entran solas en la comprobación.
 */

/** Tipos de columna que no admiten texto. Cualquier otro se trata como texto. */
const NOT_TEXT = new Set<unknown>(['uuid', 'enum', 'timestamptz', 'smallint', 'int', 'boolean']);

const textColumns = (entity: typeof SupportTicket | typeof TicketComment) =>
  getMetadataArgsStorage()
    .columns.filter((column) => column.target === entity && !NOT_TEXT.has(column.options.type))
    .map((column) => column.propertyName);

const row = (entity: typeof SupportTicket | typeof TicketComment) =>
  Object.fromEntries(
    textColumns(entity).map((column) => [column, mark(`${entity.name}.${column}`)]),
  );

const ticket = () => ({ ...row(SupportTicket), id: ID, status: 'OPEN', type: 'PQR' });
const comment = () => ({ ...row(TicketComment), id: ID, ticketId: ID, isInternal: true });
const attachment: TicketCommentAttachment = {
  id: ID,
  filename: mark('adjunto.filename'),
  contentType: 'image/jpeg',
  sizeBytes: 10,
  status: 'IN_REVIEW',
};

/** Todo lo que una mutación de Soporte puede devolver, suelto y anidado. */
const everything = () => ({
  ...ticket(),
  ...comment(),
  ticket: ticket(),
  comment: comment(),
  attachments: [attachment],
});

const controller = () => {
  const service = answering(everything());
  const Controller = AssuranceController as unknown as new (
    ...args: unknown[]
  ) => AssuranceController;
  return new Controller(...Array.from({ length: AssuranceController.length }, () => service));
};

/** Argumentos según los parámetros que declara la ruta. */
const argsFor = (name: string): unknown[] => {
  const declared = (Reflect.getMetadata(ROUTE_ARGS_METADATA, AssuranceController, name) ??
    {}) as Record<string, { index: number }>;
  const args: unknown[] = [];
  for (const [key, { index }] of Object.entries(declared)) {
    const kind = key.split(':')[0];
    if (kind === String(RouteParamtypes.BODY)) {
      args[index] = { expedienteId: ID, expedienteFullName: 'x', isInternal: false };
    } else if (kind === String(RouteParamtypes.PARAM)) {
      args[index] = ID;
    } else {
      // Decoradores propios: sirve de actor y de lista de permisos.
      args[index] = Object.assign([] as string[], actor);
    }
  }
  return args;
};

const marksIn = (value: unknown): string[] =>
  [
    ...new Set(
      (JSON.stringify(value).match(new RegExp(`${MARK}-[A-Za-z.]+`, 'g')) ?? []).map((found) =>
        found.slice(MARK.length + 1),
      ),
    ),
  ].sort();

describe('AuditInterceptor — Soporte sin asunto, texto de comentarios ni nombres de archivo', () => {
  /** Columnas de texto que sí identifican el asiento: números, códigos y referencias. */
  const KEPT_TEXT = [
    'SupportTicket.pqrCun',
    'SupportTicket.requesterRefId',
    'SupportTicket.subjectRefId',
    'SupportTicket.ticketNumber',
    'TicketComment.authorKind',
  ];

  it('las columnas de texto de las entidades se leen de sus metadatos', () => {
    expect(textColumns(SupportTicket)).toEqual(
      expect.arrayContaining(['subject', 'description', 'ticketNumber']),
    );
    expect(textColumns(TicketComment)).toEqual(expect.arrayContaining(['body']));
  });

  it('solo las políticas de SLA quedan fuera del interceptor (auditan por su cuenta)', () => {
    expect(
      mutationHandlers(AssuranceController).filter((name) => skipsAudit(AssuranceController, name)),
    ).toEqual(['createSlaPolicy', 'updateSlaPolicy']);
  });

  it.each(auditedMutations(AssuranceController))(
    '%s conserva los identificadores y ningún texto libre',
    async (name) => {
      const method = RequestMethod[routeMethod(AssuranceController, name)!];

      const { newValue } = await auditedValue(controller(), name, method, argsFor(name));

      expect(marksIn(newValue).filter((found) => !KEPT_TEXT.includes(found))).toEqual([]);
      expect(newValue).toMatchObject({
        id: ID,
        status: 'OPEN',
        ticketNumber: mark('SupportTicket.ticketNumber'),
      });
    },
  );
});
