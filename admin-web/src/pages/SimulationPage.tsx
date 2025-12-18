import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import {
  Box, Button, Chip, Dialog, DialogContent, DialogTitle,
  Divider, FormControl, FormControlLabel, Grid, InputLabel, MenuItem,
  Select, Switch, TextField, Typography, IconButton
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';

type FeedItem = {
  id: number;
  title: string;
  published_at: string | null;
  category: string | null;
  instruments: { symbol: string; mic: string | null }[];
  signal: 'buy' | 'sell' | 'neutral' | null;
  confidence: number | null;
  summary_15w?: string | null;
  explanation_plain?: string | null;
  source: string | null;
};

type Article = any;

const defaultSettings = {
  signal: 'all' as 'all' | 'buy' | 'sell' | 'neutral',
  market: '',
  category: '',
  q: '',
  compact: false,
  dark: true,
};

export default function SimulationPage(){
  const [settings, setSettings] = useState(()=>{
    try { return { ...defaultSettings, ...JSON.parse(localStorage.getItem('simSettings')||'{}') }; }
    catch { return defaultSettings; }
  });
  const [items, setItems] = useState<FeedItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [loadedRemote, setLoadedRemote] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<Article | null>(null);

  const params = useMemo(()=>{
    const p: any = {};
    if (settings.signal && settings.signal !== 'all') p.signal = settings.signal;
    if (settings.market) p.market = settings.market;
    if (settings.category) p.category = settings.category;
    if (settings.q) p.q = settings.q;
    if (cursor) p.cursor = cursor;
    return p;
  }, [settings, cursor]);

  async function load(reset=false){
    setLoading(true);
    try{
      const { data } = await api.get('/feed', { params });
      setItems(reset? (data.items||[]) : [...items, ...(data.items||[])]);
      setCursor(data.nextCursor ?? null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(()=>{ load(true); /* eslint-disable-next-line */ }, [settings.signal, settings.market, settings.category, settings.q]);

  // load remote settings first time
  useEffect(()=>{
    (async ()=>{
      try{
        const { data } = await api.get('/admin/settings/web_simulation');
        if (data && Object.keys(data).length){
          setSettings((s:any)=> ({ ...s, ...data }));
        }
      } catch(e) { /* ignore */ }
      finally { setLoadedRemote(true); }
    })();
  }, []);

  const applySettings = async ()=>{
    setSaving(true);
    try{
      // persist to server
      await api.put('/admin/settings/web_simulation', settings);
      // also persist locally
      localStorage.setItem('simSettings', JSON.stringify(settings));
      await load(true);
    } finally {
      setSaving(false);
    }
  };
  const resetSettings = ()=>{
    setSettings(defaultSettings);
    localStorage.removeItem('simSettings');
  };

  const themeBg = settings.dark ? '#09090b' : '#fafafa';
  const cardBg = settings.dark ? '#18181b' : '#ffffff';
  const border = settings.dark ? '#27272a' : '#e5e7eb';
  const textPrimary = settings.dark ? '#e4e4e7' : '#111827';
  const textSecondary = settings.dark ? '#a1a1aa' : '#6b7280';

  return (
    <Grid container spacing={2}>
      <Grid item xs={12} md={4} lg={3}>
        <Box sx={{ p:2, border:'1px solid #333', borderRadius:2 }}>
          <Typography variant='h6' sx={{ mb:2 }}>Simulation Settings</Typography>

          <FormControl fullWidth sx={{ mb:2 }}>
            <InputLabel id='sig'>Signal</InputLabel>
            <Select labelId='sig' label='Signal' value={settings.signal}
              onChange={e=>setSettings(s=>({...s, signal: e.target.value as any}))}>
              {['all','buy','sell','neutral'].map(x=> <MenuItem key={x} value={x}>{x}</MenuItem>)}
            </Select>
          </FormControl>

          <TextField fullWidth label='Market (MIC)' value={settings.market}
            onChange={e=>setSettings(s=>({...s, market:e.target.value}))} sx={{ mb:2 }} />

          <TextField fullWidth label='Category' value={settings.category}
            onChange={e=>setSettings(s=>({...s, category:e.target.value}))} sx={{ mb:2 }} />

          <TextField fullWidth label='Search' value={settings.q}
            onChange={e=>setSettings(s=>({...s, q:e.target.value}))} sx={{ mb:2 }} />

          <FormControlLabel control={<Switch checked={settings.compact}
            onChange={e=>setSettings(s=>({...s, compact:e.target.checked}))} />} label='Compact cards' />
          <FormControlLabel control={<Switch checked={settings.dark}
            onChange={e=>setSettings(s=>({...s, dark:e.target.checked}))} />} label='Dark theme' />

          <Box sx={{ display:'flex', gap:1, mt:2 }}>
            <Button variant='contained' onClick={applySettings} disabled={saving}>{saving? 'Saving…':'Apply & Save'}</Button>
            <Button onClick={resetSettings}>Reset</Button>
          </Box>

          <Divider sx={{ my:2 }} />
          <Button fullWidth disabled={loading || !cursor} onClick={()=>load(false)}>Load more</Button>
        </Box>
      </Grid>

      <Grid item xs={12} md={8} lg={9}>
        <Box sx={{ p:2, backgroundColor: themeBg, minHeight: 600, borderRadius:2, border:`1px solid ${border}` }}>
          <Typography sx={{ color: textSecondary, mb:1 }}>Feed preview</Typography>
          <Box sx={{ display:'flex', flexDirection:'column' }}>
            {items.map(item=> (
              <Box key={item.id} onClick={async()=>{
                  const { data } = await api.get(`/articles/${item.id}`);
                  setSelected(data);
                }}
                sx={{ mb: settings.compact?1.0:1.5, p: settings.compact?1.25:1.5, backgroundColor: cardBg, border:`1px solid ${border}`, borderRadius:2, cursor:'pointer' }}>
                <Typography sx={{ color: textPrimary, fontSize: settings.compact?14:16, mb:0.5 }}>{item.title}</Typography>
                <Box sx={{ display:'flex', flexWrap:'wrap', gap:1, alignItems:'center' }}>
                  <Typography sx={{ color: textSecondary, fontSize:12 }}>Source: {item.source||'-'}</Typography>
                  <Typography sx={{ color: textSecondary, fontSize:12 }}>Category: {item.category||'-'}</Typography>
                  <Typography sx={{ color: item.signal==='buy'?'#10b981': item.signal==='sell'?'#ef4444': textSecondary, fontSize:12 }}>Signal: {item.signal||'neutral'}</Typography>
                  <Typography sx={{ color: textSecondary, fontSize:12 }}>Conf: {item.confidence?.toFixed?.(2) ?? '-'}</Typography>
                </Box>
                {item.summary_15w && (
                  <Typography sx={{ color: textSecondary, fontSize:12, mt:0.5 }}>{item.summary_15w}</Typography>
                )}
                {item.explanation_plain && (
                  <Typography sx={{ color: textSecondary, fontSize:12, mt:0.5 }}>
                    {item.explanation_plain.slice(0,160)}{item.explanation_plain.length>160?'…':''}
                  </Typography>
                )}
                <Box sx={{ mt:0.75, display:'flex', flexWrap:'wrap', gap:0.75, alignItems:'center' }}>
                  {item.instruments?.slice(0,4).map((ins,idx)=> (
                    <Chip key={idx} size='small' label={`${ins.symbol}${ins.mic?`·${ins.mic}`:''}`} sx={{ bgcolor: settings.dark?'#27272a':'#f3f4f6', color:'#fff' }} />
                  ))}
                  <Chip size='small' label={item.category || 'uncategorized'} sx={{ bgcolor: settings.dark?'#1f2937':'#e5e7eb', color:'#e5e7eb' }} />
                  {item.signal && (
                    <Chip size='small' label={`${item.signal} ${item.confidence!=null?`(${(item.confidence*100).toFixed(0)}%)`:''}`} sx={{ bgcolor: item.signal==='buy'?'#065f46':'#7f1d1d', color:'#fff' }} />
                  )}
                </Box>
              </Box>
            ))}
            {!items.length && !loading && (
              <Typography sx={{ color: textSecondary }}>No items for current filters.</Typography>
            )}
          </Box>
        </Box>
      </Grid>

      <Dialog open={!!selected} onClose={()=>setSelected(null)} fullWidth maxWidth='md'>
        <DialogTitle>
          Preview
          <IconButton onClick={()=>setSelected(null)} sx={{ position:'absolute', right:8, top:8 }} aria-label='close'>
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        <DialogContent>
          {selected ? (
            <Box>
              <Typography variant='h6' sx={{ mb:1 }}>{selected.title}</Typography>
              <Typography variant='body2' sx={{ color:'#6b7280', mb:2 }}>Source: {selected.source_domain || '-'} · {selected.published_at ?? ''}</Typography>
              <Typography sx={{ mb:1.5 }}>{selected.summary_15w}</Typography>
              <Typography sx={{ whiteSpace:'pre-wrap' }}>{selected.explanation_plain}</Typography>
            </Box>
          ) : null}
        </DialogContent>
      </Dialog>
    </Grid>
  );
}
