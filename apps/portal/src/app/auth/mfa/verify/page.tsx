// apps/portal/src/app/auth/mfa/verify/page.tsx
import { AuthIntro } from '@/components/auth/AuthIntro';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { LoginBrandPanel } from '@/components/auth/LoginBrandPanel';
import { MfaVerifyForm } from '@/components/auth/MfaVerifyForm';

export default function MfaVerifyPage() {
  return (
    <AuthScreen
      ariaLabel="Verificación en dos pasos"
      aside={<LoginBrandPanel />}
      intro={
        <AuthIntro
          as="h2"
          title="Verificación en dos pasos"
          description="Ingresa el código de 6 dígitos"
        />
      }
    >
      <MfaVerifyForm />
    </AuthScreen>
  );
}
