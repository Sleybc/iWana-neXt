'use client';

import * as React from 'react';
import { overlayEdgeClassName } from './ModalLayer';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { cn } from '../lib/utils';
import { usePortalContainer } from '../lib/portal-container';

const Popover = PopoverPrimitive.Root;

const PopoverTrigger = PopoverPrimitive.Trigger;

const PopoverContent = React.forwardRef<
  React.ElementRef<typeof PopoverPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Content> &
    Pick<React.ComponentPropsWithoutRef<typeof PopoverPrimitive.Portal>, 'container'>
>(({ className, align = 'center', sideOffset = 4, container, ...props }, ref) => {
  // Dentro de una capa modal el portal va a la capa, no a `body`: su trampa de Tab vigila ese contenedor.
  const layerContainer = usePortalContainer();
  return (
    <PopoverPrimitive.Portal container={container ?? layerContainer}>
      <PopoverPrimitive.Content
        ref={ref}
        align={align}
        sideOffset={sideOffset}
        className={cn(
          overlayEdgeClassName,
          'z-(--z-popover) w-72 rounded-2xl border bg-white p-4 text-iwana-neutral-800 shadow-iwana-overlay outline-none dark:bg-dark-surface-3 dark:text-iwana-neutral-300',
          'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2',
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  );
});
PopoverContent.displayName = PopoverPrimitive.Content.displayName;

export { Popover, PopoverTrigger, PopoverContent };
