import { WorkerHost } from '@nestjs/bullmq';
import { BeforeApplicationShutdown, Injectable, OnApplicationShutdown } from '@nestjs/common';
import { DiscoveryService } from '@nestjs/core';

/**
 * Termina los jobs en curso antes de que se cierren las colas, PostgreSQL y Redis. Va en el módulo
 * raíz: sus ganchos corren primero y `@nestjs/bullmq` cerraría las colas antes que los workers.
 */
@Injectable()
export class QueueWorkersShutdown implements BeforeApplicationShutdown, OnApplicationShutdown {
  constructor(private readonly discovery: DiscoveryService) {}

  // Dejan de tomar jobs ya; los que están en curso terminan mientras se cierra el HTTP. No se
  // espera: una conexión que Nginx retenga no debe comerse el margen de los jobs.
  beforeApplicationShutdown(): void {
    void this.closeWorkers();
  }

  async onApplicationShutdown(): Promise<void> {
    await this.closeWorkers();
  }

  // `Worker.close()` devuelve la misma promesa si ya se está cerrando. `allSettled` y la función
  // `async`: el getter `worker` lanza sin worker registrado y no puede cortar la espera del resto.
  private closeWorkers(): Promise<unknown> {
    return Promise.allSettled(
      this.discovery
        .getProviders()
        .map(({ instance }) => instance)
        .filter((instance): instance is WorkerHost => instance instanceof WorkerHost)
        .map(async (host) => host.worker.close()),
    );
  }
}
