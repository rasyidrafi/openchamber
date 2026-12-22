import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { runtimeFetch } from '@/lib/runtime-fetch';

const localModelSchema = z.object({
    id: z.string(), description: z.string().optional(), installed: z.boolean(), downloading: z.boolean(),
    downloadProgress: z.number().nullable(), downloadError: z.string().nullable(),
    downloadBytes: z.number().optional(), speakers: z.array(z.string()).optional(), languages: z.array(z.string()).optional(),
});

export type DictationModelState = z.infer<typeof localModelSchema>;
const statusSchema = z.object({
    models: z.array(localModelSchema).optional(),
    ttsModels: z.array(localModelSchema).optional(),
    activeModel: z.string().nullable().optional(),
});
export function useLocalSttModels(savedModelId: string, directory?: string) {
    const base = directory ? '/api/machine-voice' : '/api/dictation';
    const [status, setStatus] = useState<'loading' | 'failed' | 'ready'>('loading');
    const [recognition, setRecognition] = useState<DictationModelState[]>([]);
    const [activeModel, setActiveModel] = useState<string | null>(null);
    const version = useRef(0);
    const [models, setModels] = useState<DictationModelState[]>([]);
    const [requestingId, setRequestingId] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        const current = ++version.current;
        try {
            const response = await runtimeFetch(`${base}/status`, { directory, query: { provider: 'local', localModel: savedModelId } });
            if (!response.ok) throw new Error('Dictation unavailable');
            const result = statusSchema.safeParse(await response.json());
            if (!result.success || (!result.data.models && !result.data.ttsModels)) throw new Error('Dictation status unavailable');
            if (version.current !== current) return;
            setStatus('ready');
            if (result.data.models) setRecognition(result.data.models);
            if (result.data.ttsModels) setModels(result.data.ttsModels);
            setActiveModel(result.data.activeModel ?? null);
        } catch {
            if (version.current === current) setStatus('failed');
        }
    }, [base, directory, savedModelId]);

    useEffect(() => {
        void refresh();
        return () => { version.current++; };
    }, [refresh]);

    const anyDownloading = [...models, ...recognition].some(model => model.downloading);
    useEffect(() => {
        if (!anyDownloading) return;
        let stopped = false;
        const poll = async () => {
            await refresh();
            if (!stopped) timer = setTimeout(poll, 2000);
        };
        let timer = setTimeout(poll, 2000);
        return () => { stopped = true; clearTimeout(timer); };
    }, [anyDownloading, refresh]);

    const request = useCallback(async (modelId: string, method: 'POST' | 'DELETE', accepted = false) => {
        setRequestingId(modelId);
        try {
            const path = method === 'POST'
                ? `${base}/models/${encodeURIComponent(modelId)}/download`
                : `${base}/models/${encodeURIComponent(modelId)}`;
            const response = await runtimeFetch(path, accepted && method === 'POST'
                ? { directory, method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ acceptedLicense: 'OpenRAIL-M-2022-08-18' }) }
                : { directory, method });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            await refresh();
        } catch (error) {
            const report = (m: DictationModelState) => m.id === modelId ? { ...m, downloadError: String(error) } : m;
            setModels(previous => previous.map(report));
            setRecognition(previous => previous.map(report));
        } finally {
            setRequestingId(null);
        }
    }, [refresh, base, directory]);

    return { models, recognition, activeModel, requestingId, request, refresh, status };
}
