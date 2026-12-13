'use client';

import { useCallback, useEffect, useState } from 'react';
import { CircleAlert, FlaskConical } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  EmptyState,
  Input,
  Panel,
  Select,
  SkeletonBlock,
} from '@iwana/ui';
import {
  ApiError,
  COMMERCIAL_PICKER_LIMIT,
  commercialApi,
  type SimulateTaxDto,
  type TaxApplicationSnapshot,
  type TaxDefinition,
} from '@/lib/api-client';
import { useRulesAccess } from '@/components/commercial/commercial-access';
import {
  TAX_SEGMENT_LABELS,
  TAX_TREATMENT_LABELS,
  resolveTaxLabel,
} from '@/components/commercial/commercial-labels';

export function TaxSimulatorPanel() {
  // `GET /taxation/definitions` exige `taxation.read`; con solo `taxation.simulate` no se consulta.
  const { loading: accessLoading, canReadTax } = useRulesAccess();
  const [personType, setPersonType] = useState<SimulateTaxDto['personType']>('NATURAL');
  const [segment, setSegment] = useState<SimulateTaxDto['segment']>('RESIDENTIAL');
  const [stratum, setStratum] = useState<string>('');
  const [municipalityCode, setMunicipalityCode] = useState<string>('');
  const [definitions, setDefinitions] = useState<TaxDefinition[]>([]);
  const [definitionsError, setDefinitionsError] = useState<string | null>(null);
  const [definitionsReloadToken, setDefinitionsReloadToken] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<TaxApplicationSnapshot[] | null>(null);
  const [hasSimulated, setHasSimulated] = useState(false);

  const loadDefinitions = useCallback(async () => {
    setDefinitionsError(null);
    try {
      const result = await commercialApi.listTaxDefinitions({
        isActive: true,
        limit: COMMERCIAL_PICKER_LIMIT,
      });
      setDefinitions(result.data);
    } catch (err) {
      setDefinitions([]);
      setDefinitionsError(
        err instanceof ApiError
          ? err.message
          : 'No pudimos cargar los nombres de los impuestos. Reintenta en unos minutos.',
      );
    }
  }, []);

  useEffect(() => {
    if (accessLoading || !canReadTax) return;
    void loadDefinitions();
  }, [accessLoading, canReadTax, loadDefinitions, definitionsReloadToken]);

  const resolveDefinitionLabel = (taxDefinitionId: string): string => {
    const def = definitions.find((item) => item.id === taxDefinitionId);
    if (!def) {
      return 'Impuesto';
    }
    return `${def.name} (${def.code})`;
  };

  const handleSimulate = async () => {
    setLoading(true);
    setError(null);
    setResults(null);
    setHasSimulated(true);
    try {
      const dto: SimulateTaxDto = {
        personType,
        segment,
        ...(stratum ? { stratum: Number(stratum) } : {}),
        ...(municipalityCode ? { municipalityCode } : {}),
      };
      const data = await commercialApi.simulateTax(dto);
      setResults(data.applications);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : 'No pudimos simular. Revisa los parámetros e intenta de nuevo.',
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Panel
        title="Simulador"
        description="Evalúa qué reglas tributarias aplican según tipo de persona, segmento, estrato y municipio."
      >
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            id="tax-simulator-person-type"
            label="Tipo de persona"
            value={personType}
            onChange={(e) => setPersonType(e.target.value as SimulateTaxDto['personType'])}
          >
            <option value="NATURAL">Persona natural</option>
            <option value="JURIDICA">Persona jurídica</option>
          </Select>
          <Select
            id="tax-simulator-segment"
            label="Segmento"
            value={segment}
            onChange={(e) => setSegment(e.target.value as SimulateTaxDto['segment'])}
          >
            <option value="RESIDENTIAL">Residencial</option>
            <option value="SOHO">SOHO (oficina pequeña)</option>
            <option value="PYME">PyME</option>
            <option value="CORPORATE">Corporativo</option>
          </Select>
          <Input
            id="tax-simulator-stratum"
            label="Estrato"
            type="number"
            min={1}
            max={6}
            placeholder={personType === 'NATURAL' ? 'Obligatorio (1 – 6)' : 'Opcional (1 – 6)'}
            value={stratum}
            onChange={(e) => setStratum(e.target.value)}
          />
          <Input
            id="tax-simulator-municipality"
            label="Municipio"
            placeholder="Ej. 11001"
            helperText="Código DANE de 5 dígitos. Opcional."
            value={municipalityCode}
            onChange={(e) => setMunicipalityCode(e.target.value)}
          />
        </div>

        <div className="mt-4 flex justify-end">
          <Button onClick={() => void handleSimulate()} disabled={loading} loading={loading}>
            <FlaskConical aria-hidden="true" />
            Simular
          </Button>
        </div>
      </Panel>

      {!accessLoading && !canReadTax && (
        <Alert variant="info" icon={<CircleAlert />}>
          <AlertTitle>Nombres de reglas no disponibles</AlertTitle>
          <AlertDescription>
            Puedes simular, pero tu acceso no permite ver los nombres de los impuestos. Los
            resultados se muestran con un nombre general.
          </AlertDescription>
        </Alert>
      )}

      {definitionsError && (
        <Alert
          variant="warning"
          icon={<CircleAlert />}
          action={
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setDefinitionsReloadToken((current) => current + 1)}
            >
              Reintentar
            </Button>
          }
        >
          <AlertTitle>Nombres de impuestos no disponibles</AlertTitle>
          <AlertDescription>{definitionsError}</AlertDescription>
        </Alert>
      )}

      {error && (
        <Alert variant="error" icon={<CircleAlert />}>
          <AlertTitle>No fue posible simular</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {loading && <SkeletonBlock className="h-32" />}

      {!loading && !hasSimulated && (
        <EmptyState
          variant="block"
          title="Sin simulación aún"
          message='Configura los parámetros y pulsa "Simular" para ver las reglas aplicables.'
        />
      )}

      {!loading && results !== null && (
        <div className="flex flex-col gap-3">
          <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
            Resultado — {resolveTaxLabel(TAX_SEGMENT_LABELS, segment)}
            {stratum ? ` · estrato ${stratum}` : ''}
          </p>

          {results.length === 0 ? (
            <Alert variant="warning" icon={<CircleAlert />}>
              <AlertTitle>Sin reglas aplicables</AlertTitle>
              <AlertDescription>
                No hay reglas tributarias para estos parámetros. Revisa las reglas de aplicación
                configuradas.
              </AlertDescription>
            </Alert>
          ) : (
            <div className="flex flex-col gap-2">
              {results.map((snap, index) => (
                <Card key={`${snap.taxDefinitionId}-${snap.ruleId}-${index}`} padding="none">
                  <CardContent>
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-iwana-primary dark:text-white/90">
                        {resolveDefinitionLabel(snap.taxDefinitionId)}
                      </p>
                      {index === 0 ? <Badge variant="lime">Regla ganadora</Badge> : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-iwana-neutral-700 dark:text-iwana-neutral-400">
                      <span>
                        Tratamiento:{' '}
                        <strong className="text-iwana-neutral-800 dark:text-iwana-neutral-300">
                          {resolveTaxLabel(TAX_TREATMENT_LABELS, snap.treatment)}
                        </strong>
                      </span>
                      {snap.effectiveRate !== null && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>
                            Tasa efectiva:{' '}
                            <strong className="font-mono tabular-nums text-iwana-neutral-800 dark:text-iwana-neutral-300">
                              {snap.effectiveRate}%
                            </strong>
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>
                        Prioridad:{' '}
                        <strong className="font-mono tabular-nums text-iwana-neutral-800 dark:text-iwana-neutral-300">
                          {snap.priorityMatched}
                        </strong>
                      </span>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
