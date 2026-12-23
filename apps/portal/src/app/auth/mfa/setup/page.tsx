// apps/portal/src/app/auth/mfa/setup/page.tsx
import { AuthIntro } from '@/components/auth/AuthIntro';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { LoginBrandPanel } from '@/components/auth/LoginBrandPanel';
import { MfaSetupForm } from '@/components/auth/MfaSetupForm';

export default function MfaSetupPage() {
  return (
    <AuthScreen
      ariaLabel="Configuración de la verificación en dos pasos"
      aside={<LoginBrandPanel />}
      intro={
        <AuthIntro
          as="h2"
          title="Configurar autenticación segura"
          description="Tu cuenta requiere verificación en dos pasos para proteger el acceso"
        />
      }
    >
      <MfaSetupForm />
    </AuthScreen>
  );
}
