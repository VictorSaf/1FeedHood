import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { Box, Button, Dialog, DialogTitle, DialogContent, Grid, TextField, Typography, Stack, Chip, FormControl, InputLabel, Select, MenuItem } from '@mui/material';

type Model = any;

export default function ModelsPage(){
  const [rows, setRows] = useState<Model[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<any>({ provider:'ollama', temperature:0.2, top_p:0.9 });
  const [ollamaOK, setOllamaOK] = useState<boolean | null>(null);
  const [remoteModels, setRemoteModels] = useState<string[]>([]);

  const load = async ()=> { const { data } = await api.get('/admin/models'); setRows(data); };
  const checkOllama = async ()=>{
    try{
      const h = await api.get('/admin/ollama/health');
      setOllamaOK(!!h.data?.ok);
      const list = await api.get('/admin/ollama/models');
      setRemoteModels(Array.isArray(list.data)? list.data: []);
    } catch { setOllamaOK(false); setRemoteModels([]); }
  };
  useEffect(()=>{ load(); checkOllama(); },[]);

  const save = async ()=>{
    if(form.id){ await api.put(`/admin/models/${form.id}`, form); } else { await api.post('/admin/models', form); }
    setOpen(false); setForm({ provider:'ollama', temperature:0.2, top_p:0.9 }); load();
  };

  return (
    <Box>
      <Box sx={{ display:'flex', justifyContent:'space-between', alignItems:'center', mb:2 }}>
        <Stack direction='row' spacing={2} alignItems='center'>
          <Typography variant='h6'>Models</Typography>
          {ollamaOK===true && <Chip label='Ollama: Connected' color='success' size='small'/>}
          {ollamaOK===false && <Chip label='Ollama: Unreachable' color='error' size='small'/>}
        </Stack>
        <Stack direction='row' spacing={1}>
          <Button variant='outlined' onClick={checkOllama}>Check Ollama</Button>
          <Button variant='contained' onClick={()=>{ setForm({ provider:'ollama', temperature:0.2, top_p:0.9 }); setOpen(true); }}>Add</Button>
        </Stack>
      </Box>
      <Grid container spacing={2}>
        {rows.map((r:any)=> (
          <Grid item xs={12} md={6} key={r.id}>
            <Box sx={{ p:2, border:'1px solid #333', borderRadius:2 }}>
              <Typography sx={{ fontWeight:600 }}>{r.name}</Typography>
              <Typography variant='body2'>Provider: {r.provider} · Model: {r.model_id}</Typography>
              <Typography variant='body2'>Temp: {r.temperature} · top_p: {r.top_p} · top_k: {r.top_k ?? '-'} · max_tokens: {r.max_tokens ?? '-'}</Typography>
              <Stack direction='row' spacing={1} sx={{ mt:1 }}>
                <Button size='small' variant='outlined' onClick={()=>{ setForm(r); setOpen(true); }}>Edit</Button>
                <Button size='small' color='error' onClick={async()=>{
                  if (!confirm('Delete this model configuration?')) return;
                  await api.delete(`/admin/models/${r.id}`);
                  load();
                }}>Delete</Button>
              </Stack>
            </Box>
          </Grid>
        ))}
      </Grid>

      <Dialog open={open} onClose={()=>setOpen(false)} fullWidth maxWidth='sm'>
        <DialogTitle>{form.id? 'Edit Model':'Add Model'}</DialogTitle>
        <DialogContent>
          <TextField fullWidth label='Name' value={form.name||''} onChange={e=>setForm({...form,name:e.target.value})} sx={{ my:1 }}/>
          <TextField fullWidth label='Provider' value={form.provider||'ollama'} onChange={e=>setForm({...form,provider:e.target.value})} sx={{ my:1 }}/>
          {remoteModels.length>0 ? (
            <FormControl fullWidth sx={{ my:1 }}>
              <InputLabel id='modelid'>Model</InputLabel>
              <Select labelId='modelid' label='Model' value={form.model_id||''} onChange={(e)=> setForm({...form, model_id: e.target.value})}>
                {remoteModels.map(m=> <MenuItem key={m} value={m}>{m}</MenuItem>)}
              </Select>
            </FormControl>
          ) : (
            <TextField fullWidth label='Model ID' value={form.model_id||''} onChange={e=>setForm({...form,model_id:e.target.value})} sx={{ my:1 }}/>
          )}
          <TextField fullWidth type='number' label='Temperature' value={form.temperature??0.2} onChange={e=>setForm({...form,temperature:Number(e.target.value)})} sx={{ my:1 }}/>
          <TextField fullWidth type='number' label='top_p' value={form.top_p??0.9} onChange={e=>setForm({...form,top_p:Number(e.target.value)})} sx={{ my:1 }}/>
          <TextField fullWidth type='number' label='top_k' value={form.top_k??''} onChange={e=>setForm({...form,top_k:Number(e.target.value)})} sx={{ my:1 }}/>
          <TextField fullWidth type='number' label='max_tokens' value={form.max_tokens??''} onChange={e=>setForm({...form,max_tokens:Number(e.target.value)})} sx={{ my:1 }}/>
          <Box sx={{ display:'flex', justifyContent:'flex-end', gap:1, my:1 }}>
            <Button onClick={()=>setOpen(false)}>Cancel</Button>
            <Button variant='contained' onClick={save}>Save</Button>
          </Box>
        </DialogContent>
      </Dialog>
    </Box>
  );
}
