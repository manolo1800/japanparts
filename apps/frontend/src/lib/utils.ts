import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * URL base de la API para usar desde el navegador.
 * Siempre es una ruta relativa del mismo dominio (por defecto `/api`), que el
 * proxy de Next.js reenvía al backend interno. Así se evitan peticiones
 * cross-origin (CORS / preflight) y URLs absolutas incorrectas en el build.
 */
export function getPublicApiBaseUrl(): string {
  const envUrl = process.env.NEXT_PUBLIC_API_URL;
  if (envUrl && envUrl.startsWith('/')) {
    return envUrl.replace(/\/$/, '');
  }
  return '/api';
}

export function getStorageUrl(url?: string | null): string {
  if (!url) return '';
  if (url.startsWith('http')) return url;
  const baseUrl = getPublicApiBaseUrl();
  return `${baseUrl}${url.startsWith('/') ? '' : '/'}${url}`;
}
