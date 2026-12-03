import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';
import {
  AccessPermissionKey,
  PORTAL_SEARCH_GROUP_TYPES,
  PORTAL_SEARCH_IDENTIFIER_KINDS,
  UserRole,
} from '@iwana/shared';
import {
  PortalSearchProviderMarker,
  type PortalSearchProvider,
} from '../ports/portal-search-provider.port';

const TENANT_ROLES = new Set<string>(Object.values(UserRole));
const PERMISSION_KEYS = new Set<string>(Object.values(AccessPermissionKey));
const GROUP_TYPES = new Set<string>(PORTAL_SEARCH_GROUP_TYPES);
const IDENTIFIER_KINDS = new Set<string>(PORTAL_SEARCH_IDENTIFIER_KINDS);

/** Motivo por el que un proveedor no se registra; null si es válido (D3, falla cerrado). */
export function portalSearchProviderDefect(candidate: unknown): string | null {
  if (candidate === null || typeof candidate !== 'object') return 'no es un objeto';
  const provider = candidate as Partial<PortalSearchProvider>;
  if (typeof provider.group !== 'string' || !GROUP_TYPES.has(provider.group)) {
    return 'grupo desconocido';
  }
  if (
    provider.requiredRoles !== undefined &&
    (!Array.isArray(provider.requiredRoles) ||
      provider.requiredRoles.length === 0 ||
      provider.requiredRoles.some((role) => !TENANT_ROLES.has(role)))
  ) {
    return 'sin roles de tenant declarados';
  }
  const keys =
    typeof provider.requiredPermission === 'string'
      ? [provider.requiredPermission]
      : provider.requiredPermission;
  if (!Array.isArray(keys) || keys.length === 0 || keys.some((key) => !PERMISSION_KEYS.has(key))) {
    return 'sin permiso declarado';
  }
  if (
    !Array.isArray(provider.identifierKinds) ||
    provider.identifierKinds.some((kind) => !IDENTIFIER_KINDS.has(kind)) ||
    typeof provider.searchesText !== 'boolean'
  ) {
    return 'tipos de consulta inválidos';
  }
  if (typeof provider.search !== 'function') return 'sin método search';
  return null;
}

/** Descubre los proveedores marcados en los módulos dueños y descarta los inválidos. */
@Injectable()
export class PortalSearchProviderRegistry implements OnModuleInit {
  private readonly logger = new Logger(PortalSearchProviderRegistry.name);
  private registered: readonly PortalSearchProvider[] = [];

  constructor(private readonly discovery: DiscoveryService) {}

  onModuleInit(): void {
    const candidates = this.discovery
      .getProviders({ metadataKey: PortalSearchProviderMarker.KEY })
      .map((wrapper) => wrapper.instance as unknown);
    this.registered = this.register(candidates);
  }

  providers(): readonly PortalSearchProvider[] {
    return this.registered;
  }

  /** Expuesto para pruebas: valida y ordena por el orden canónico de grupos. */
  register(candidates: readonly unknown[]): readonly PortalSearchProvider[] {
    const byGroup = new Map<string, PortalSearchProvider>();
    for (const candidate of candidates) {
      const defect = portalSearchProviderDefect(candidate);
      const group = (candidate as Partial<PortalSearchProvider> | null)?.group ?? 'desconocido';
      if (defect) {
        this.logger.error(`Proveedor de búsqueda del portal descartado (${group}): ${defect}.`);
        continue;
      }
      if (byGroup.has(group)) {
        this.logger.error(`Proveedor de búsqueda del portal duplicado descartado (${group}).`);
        continue;
      }
      byGroup.set(group, candidate as PortalSearchProvider);
    }
    return PORTAL_SEARCH_GROUP_TYPES.flatMap((group) => {
      const provider = byGroup.get(group);
      return provider ? [provider] : [];
    });
  }
}
