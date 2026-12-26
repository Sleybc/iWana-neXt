import { fireEvent, render, screen } from '@testing-library/react';
import { SettingsSubTabs } from './SettingsSubTabs';

describe('SettingsSubTabs', () => {
  it('should render branding sub-sections and switch active item', () => {
    const onChange = jest.fn();

    render(
      <SettingsSubTabs
        items={[
          { id: 'identity', label: 'Identidad visual' },
          { id: 'plans', label: 'Planes' },
          { id: 'products', label: 'Productos' },
          { id: 'coverage', label: 'Cobertura' },
        ]}
        activeTab="identity"
        onChange={onChange}
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: 'Planes' }));
    expect(onChange).toHaveBeenCalledWith('plans');
  });

  it('should apply the shared focus contract to subtabs instead of the lime ring', () => {
    render(
      <SettingsSubTabs
        items={[
          { id: 'identity', label: 'Identidad visual' },
          { id: 'plans', label: 'Planes' },
        ]}
        activeTab="identity"
        onChange={jest.fn()}
      />,
    );

    const tab = screen.getByRole('tab', { name: 'Planes' });

    expect(tab).toHaveClass('focus-visible:ring-2');
    // contrato 2026-12-08 §2.4: un solo foco `ring-focus` (primary en claro, primary-300 en oscuro por token)
    expect(tab).toHaveClass('focus-visible:ring-focus');
    // §3.8: la lista recorta con overflow, así que el foco del primitive va dentro
    expect(tab).toHaveClass('focus-visible:ring-inset');
    expect(tab.className.split(/\s+/)).not.toContain('focus-visible:ring-iwana-primary');
    expect(tab.className.split(/\s+/)).not.toContain('focus-visible:ring-iwana-secondary');
  });
});
