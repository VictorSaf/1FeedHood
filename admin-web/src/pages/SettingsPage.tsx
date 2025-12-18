import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { Box, Button, Card, CardContent, Grid, Typography } from '@mui/material';

export default function SettingsPage(){
  const [meta, setMeta] = useState<{ value:any; updated_at?: string|null }>({ value:{}, updated_at: null });
  const [loading, setLoading] = useState(false);
  const load = async ()=>{
    try{
      const { data } = await api.get('/admin/settings/instruments_refresh_last/meta');
      setMeta(data || { value:{}, updated_at:null });
    } catch {}
  };
  useEffect(()=>{ load(); }, []);

  const refreshNow = async ()=>{
    setLoading(true);
    try{
      await api.post('/admin/instruments/refresh-now');
      await load();
    } finally { setLoading(false); }
  };

  const v = meta.value || {};
  const updated = meta.updated_at ? new Date(meta.updated_at).toLocaleString() : 'never';

  return (
    <Grid container spacing={2}>
      <Grid item xs={12} md={8}>
        <Card>
          <CardContent>
            <Box sx={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
              <Typography variant='h6'>Instruments Refresh</Typography>
              <Button onClick={refreshNow} disabled={loading} variant='contained'>{loading? 'Refreshing…':'Refresh now'}</Button>
            </Box>
            <Typography variant='body2' sx={{ color:'text.secondary', mt:0.5 }}>Last updated: {updated}</Typography>
            <Box sx={{ mt:2, display:'grid', gridTemplateColumns:'repeat(3, 1fr)', gap:2 }}>
              <Stat label='FX' ok={v.fx?.ok} count={v.fx?.count} />
              <Stat label='Crypto' ok={v.crypto?.ok} count={v.crypto?.count} />
              <Stat label='Nasdaq US' ok={v.nasdaq?.ok} count={v.nasdaq?.count} />
            </Box>
            <Typography variant='body2' sx={{ mt:2, whiteSpace:'pre-wrap' }}>{JSON.stringify(v, null, 2)}</Typography>
          </CardContent>
        </Card>
      </Grid>
    </Grid>
  );
}

function Stat({ label, ok, count }:{ label:string; ok?:boolean; count?:number }){
  return (
    <Box sx={{ p:2, border:'1px solid', borderColor:'divider', borderRadius:2 }}>
      <Typography variant='subtitle2'>{label}</Typography>
      <Typography variant='body2' sx={{ color: ok? 'success.main' : ok===false? 'error.main':'text.secondary' }}>
        {ok===undefined? '—' : ok? 'OK' : 'Failed'}
      </Typography>
      <Typography variant='caption' sx={{ color:'text.secondary' }}>count: {count ?? '—'}</Typography>
    </Box>
  );
}
