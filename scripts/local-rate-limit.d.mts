export function startLocalLimiter(): Promise<{
  url: string;
  token: string;
  close(): Promise<void>;
}>;
