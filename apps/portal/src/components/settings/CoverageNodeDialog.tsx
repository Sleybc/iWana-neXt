'use client';

import { useEffect, useId } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from '@iwana/ui';
import type {
  CoverageNodeConfig,
  CreateCommercialNodeDto,
  UpdateCommercialNodeDto,
} from '@/lib/api-client';

const nodeSchema = z.object({
  name: z.string().trim().min(1, 'El nombre es obligatorio.').max(150, 'Maximo 150 caracteres.'),
  latitude: z.number().min(-90, 'Latitud minima -90.').max(90, 'Latitud maxima 90.'),
  longitude: z.number().min(-180, 'Longitud minima -180.').max(180, 'Longitud maxima 180.'),
  isActive: z.boolean(),
});

type NodeFormValues = z.infer<typeof nodeSchema>;

interface CoverageNodeDialogProps {
  open: boolean;
  canEdit: boolean;
  isSubmitting: boolean;
  node: CoverageNodeConfig | null;
  defaultCoordinates: { lat: number; lng: number } | null;
  onOpenChange: (open: boolean) => void;
  onSubmit: (payload: CreateCommercialNodeDto | UpdateCommercialNodeDto) => Promise<void>;
}

export function CoverageNodeDialog({
  open,
  canEdit,
  isSubmitting,
  node,
  defaultCoordinates,
  onOpenChange,
  onSubmit,
}: CoverageNodeDialogProps) {
  const formId = useId();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<NodeFormValues>({
    resolver: zodResolver(nodeSchema),
    defaultValues: {
      name: '',
      latitude: 4.6097,
      longitude: -74.0817,
      isActive: true,
    },
  });

  useEffect(() => {
    if (!open) {
      return;
    }

    if (node) {
      reset({
        name: node.name,
        latitude: node.latitude,
        longitude: node.longitude,
        isActive: node.isActive,
      });
      return;
    }

    reset({
      name: '',
      latitude: defaultCoordinates?.lat ?? 4.6097,
      longitude: defaultCoordinates?.lng ?? -74.0817,
      isActive: true,
    });
  }, [defaultCoordinates, node, open, reset]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="md" data-testid="node-dialog" busy={isSubmitting}>
        <DialogHeader>
          <DialogTitle>{node ? 'Editar nodo' : 'Nuevo nodo'}</DialogTitle>
          <DialogDescription>
            Define nombre, coordenadas y estado del nodo comercial.
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          <form
            id={formId}
            noValidate
            className="space-y-4"
            onSubmit={handleSubmit(async (values) => {
              await onSubmit(values);
            })}
          >
            <Input
              id="node-name"
              label="Nombre"
              disabled={!canEdit || isSubmitting}
              error={errors.name?.message}
              {...register('name')}
            />

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <Input
                id="node-latitude"
                type="number"
                step="0.000001"
                label="Latitud"
                disabled={!canEdit || isSubmitting}
                error={errors.latitude?.message}
                {...register('latitude', { valueAsNumber: true })}
              />
              <Input
                id="node-longitude"
                type="number"
                step="0.000001"
                label="Longitud"
                disabled={!canEdit || isSubmitting}
                error={errors.longitude?.message}
                {...register('longitude', { valueAsNumber: true })}
              />
            </div>

            <Checkbox
              label="Nodo activo"
              disabled={!canEdit || isSubmitting}
              {...register('isActive')}
            />
          </form>
        </DialogBody>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="ghost" disabled={isSubmitting}>
              Cancelar
            </Button>
          </DialogClose>
          <Button
            type="submit"
            form={formId}
            loading={isSubmitting}
            disabled={!canEdit || isSubmitting}
          >
            {node ? 'Guardar cambios' : 'Crear nodo'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
