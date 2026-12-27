/**
 * @iwana/ui — Sistema de diseno iWana neXt.
 *
 * API pública del paquete: componentes React (shadcn/ui + Radix Primitives
 * + CVA), utilidades, hooks y arranque del tema. Los tokens de diseño no se
 * exportan desde TypeScript: su única fuente es el `@theme` de
 * `styles/globals.css` (Tailwind 4 CSS-first), que las apps importan como
 * `@iwana/ui/styles/globals.css`.
 *
 * Referencias:
 * - ADR-026: shadcn/ui + Radix Primitives + Tailwind + CVA
 * - docs/identity/ (brand guidelines iWana)
 */

// Utilidades
export * from './lib/utils';
export * from './lib/format-int';
export { interactiveFocusClassName } from './focus';
export {
  useHasOpenLayer,
  useLayerStack,
  type LayerHandle,
  type LayerOptions,
} from './lib/layer-stack';
export { useMarkTouched } from './lib/touched-fields';
export { guardLeave, setLeaveInterceptor, useLeaveGuard } from './hooks/use-leave-guard';
export { useMediaQuery } from './hooks/use-media-query';
export { SkeletonBlock } from './skeleton';
export type { SkeletonBlockProps } from './skeleton';
export {
  useDeferredInitialFocus,
  type DeferredFocusCleanup,
  type DeferredFocusEligibility,
  type DeferredFocusScheduler,
} from './hooks/use-deferred-initial-focus';

// Componentes
export * from './components/Button';
export * from './components/Input';
export * from './components/Textarea';
export * from './components/CheckboxCard';
export * from './components/Checkbox';
export * from './components/Switch';
export * from './components/SegmentedControl';
export * from './components/FilterChip';
export * from './components/CodeField';
export * from './components/RadioCardGroup';
export * from './components/Radio';
export * from './components/Disclosure';
export * from './components/Stepper';
export * from './components/FileDropzone';
export * from './components/InfoHint';
export * from './components/ModuleSubnav';
export * from './components/Select';
export * from './components/FormField';
export * from './components/FormSection';
export * from './components/FormStatus';
export * from './components/SectionHeader';
export * from './components/Card';
export * from './components/Panel';
export * from './components/ListRow';
export * from './components/ContractStatusBadge';
export * from './components/StageBadge';
export * from './components/StageProgress';
export * from './components/StockLevelBar';
export * from './components/ProvisioningStatusBadge';
export * from './components/NetworkAddressCell';
export * from './components/ServiceSummaryRow';
export * from './components/Tone';
export * from './components/MetricCard';
export * from './components/ErrorState';
export * from './components/EmptyState';
export * from './components/StackedBar';
export * from './components/DailyBars';
export * from './components/PulseStrip';
export * from './components/AttentionQueue';
export * from './components/Badge';
export * from './components/Alert';
export * from './components/Avatar';
export * from './components/FieldList';
export * from './components/Timeline';
export * from './components/DescriptionList';
export * from './components/EntityHeader';
export * from './components/KeyFactsPanel';
export * from './components/EditableCard';
export * from './components/InlineEditForm';
export * from './components/Money';
export * from './components/FormPage';
export * from './components/FormErrorSummary';
export { getInitials } from '@iwana/shared';
export * from './components/OtpInput';
export * from './components/Dialog';
export * from './components/ConfirmDialog';
export * from './components/Toast';
export * from './components/StatusPage';
export * from './components/Tabs';
export * from './components/DropdownMenu';
export * from './components/Table';
export * from './components/TableRowActions';
export * from './components/TablePager';
export * from './components/TableResultsStrip';
export * from './components/ListToolbar';
export * from './components/BulkActionBar';
export * from './components/DataList';
export * from './components/SectionAccordion';
export * from './components/ProgressMeter';
export * from './components/ReceiptProgress';
export * from './components/ChartCard';
export * from './components/ModuleDashboard';
export * from './components/PageHeader';
export * from './components/SettingsLayout';
export * from './components/ChangeSummary';
export * from './components/ModalLayer';
export * from './components/ShellSearchSheet';
export * from './components/OperationalSidePeek';
export * from './components/Popover';
export * from './components/Tooltip';
export * from './components/SidebarNav';
export * from './components/ShellHeader';
export * from './components/ShellLayout';
export * from './components/ActivityEventRow';
export * from './components/ActivityFeed';
export * from './components/LifecycleTimeline';
export * from './components/ActivityBell';
export * from './components/Calendar';
export * from './components/DatePicker';
export * from './components/MultiSelect';
export * from './components/Combobox';
export * from './components/TimePicker';
export * from './components/EventBlock';
export * from './components/DragHandle';
export * from './components/DraftEventBlock';
export * from './components/CalendarGrid';
export * from './components/TimeGrid';
export * from './components/MonthGrid';
export * from './components/AgendaDayList';
export type { CalendarEvent, CalendarEventState } from './lib/calendar-time';
// El arrastre y los límites del borrador usan la misma ventana visible que `TimeGrid`.
export { formatClock, slicesOfDay, visibleRange } from './lib/calendar-time';
export * from './components/SearchHighlight';
export * from './components/ListboxOption';
export * from './components/GlobalSearch';
export * from './components/GlobalSearchModel';
// Marco de gráficas sin Recharts; el SVG va en la entrada `@iwana/ui/chart` (ADR-112).
export { Chart, ChartSkeleton } from './components/Chart';
export type {
  BarSeries,
  ChartKind,
  ChartPlotProps,
  ChartPoint,
  ChartProps,
  ChartSeries,
  ChartSkeletonProps,
  ChartStatus,
  ChartToken,
  LineSeries,
} from './components/Chart';
export { Sparkline, hasSeriesVariation } from './components/Sparkline';
export type { SparklinePlotProps, SparklineProps } from './components/Sparkline';

// Providers
export * from './theme-bootstrap';
export * from './sidebar-bootstrap';
export * from './components/ThemeProvider';

// Shell compartido
export * from './components/ThemeToggle';

// Auth premium compartido
export * from './components/auth/AuthPremiumShell';
export * from './components/auth/AuthBrandHeader';
export * from './components/auth/auth-form-styles';
