import { useEffect } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/features/auth/useAuth';
import { useTable } from '@/features/maps/useTable';
import type { DmEntry, Entry } from './entries';

export function useJournal(campaign: string, dm: boolean, pin?: string) {
  const { profile } = useAuth();
  const url = `/api/campaigns/${encodeURIComponent(campaign)}/journal`;
  const params = new URLSearchParams();
  if (!dm) params.set('view', 'player');
  if (pin) params.set('pin', pin);
  const client = useQueryClient();
  const queryKey = ['journal', campaign, profile?.id, dm, pin];
  const refresh = () => client.invalidateQueries({ queryKey: ['journal', campaign] });
  const { connected } = useTable(campaign, msg => {
    if (msg.type === 'journal' || (pin && msg.type === 'objects' && (msg.remove.includes(pin) || msg.upsert.some(o => o.id === pin)))) void refresh();
  });
  const query = useQuery({
    queryKey, staleTime: 0, gcTime: 0,
    queryFn: async ({ signal }) => (await api<{ entries: (Entry | DmEntry)[] }>(params.size ? url + '?' + params : url, { signal })).entries,
  });
  const { refetch } = query;
  useEffect(() => {
    if (connected) void refetch({ cancelRefetch: false });
  }, [connected, refetch]);

  const save = useMutation({
    mutationFn: async (entry: Partial<DmEntry>) => {
      const result = await api<{ entries: { id: string }[] }>(entry.id ? url + '/' + entry.id : url,
        entry.id ? { method: 'PUT', body: entry } : { body: { entries: [entry] } });
      return result.entries[0].id;
    },
    onSuccess: async () => { await refresh(); },
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(url + '/' + id, { method: 'DELETE' }),
    onSuccess: async () => { await refresh(); },
  });
  return { entries: query.data ?? [], loading: query.isPending, save, remove,
    error: query.error ?? save.error ?? remove.error };
}
