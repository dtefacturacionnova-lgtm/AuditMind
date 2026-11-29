import Link from 'next/link';
import { ERROR_ACTION_CLASS, ErrorScreen } from '@/components/brand/ErrorScreen';

export default function NotFound() {
  return (
    <ErrorScreen
      title="No encontramos esta página"
      action={<Link href="/dashboard" className={ERROR_ACTION_CLASS}>Ir al inicio</Link>}
    >
      Revisa que la dirección esté bien escrita o vuelve al inicio.
    </ErrorScreen>
  );
}
