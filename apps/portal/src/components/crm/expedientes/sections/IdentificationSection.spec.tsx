import { render, screen } from '@testing-library/react';
import { IdentificationSection } from './IdentificationSection';

const baseProps = { onChange: jest.fn(), saving: false, onSave: jest.fn() };

describe('IdentificationSection — documento según crm.subscribers.document.read (S-13)', () => {
  it('sin acceso deja el documento enmascarado en solo lectura con el motivo', () => {
    render(
      <IdentificationSection
        {...baseProps}
        draftValues={{ personType: 'PERSONA_NATURAL', documentNumber: '••••5678' }}
        documentRestricted
      />,
    );

    const input = screen.getByLabelText(/número de documento/i);
    expect(input).toHaveAttribute('readonly');
    expect(input).toHaveValue('••••5678');
    expect(screen.getByText(/restringido por tu rol/i)).toBeInTheDocument();
  });

  it('con acceso el documento es editable y sin aviso', () => {
    render(
      <IdentificationSection
        {...baseProps}
        draftValues={{ personType: 'PERSONA_NATURAL', documentNumber: '12345678' }}
      />,
    );

    expect(screen.getByLabelText(/número de documento/i)).not.toHaveAttribute('readonly');
    expect(screen.queryByText(/restringido por tu rol/i)).not.toBeInTheDocument();
  });
});
