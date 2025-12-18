import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { Box, Button, Grid, MenuItem, TextField, Typography, Paper } from '@mui/material';

const TASKS = ['summary','explanation','classification'];

export default function TestPage(){
  const [models, setModels] = useState<any[]>([]);
  const [prompts, setPrompts] = useState<any[]>([]);
  const [form, setForm] = useState<any>({ task_type:'summary' });
  const [resp, setResp] = useState<string>('');

  useEffect(()=>{ (async()=>{
    const [m,p] = await Promise.all([api.get('/admin/models'), api.get('/admin/prompts')]);
    setModels(m.data); setPrompts(p.data);
  })(); },[]);

  const run = async ()=>{
    const { data } = await api.post('/admin/test', form);
    setResp(data.response || '');
  };

  return (
    <Box>
      <Typography variant='h6' sx={{ mb:2 }}>Test prompts/models</Typography>
      <Grid container spacing={2}>
        <Grid item xs={12} md={6}>
          <TextField select fullWidth label='Task Type' value={form.task_type||'summary'} onChange={e=>setForm({...form, task_type:e.target.value})} sx={{ my:1 }}>
            {TASKS.map(x=> <MenuItem key={x} value={x}>{x}</MenuItem>)}
          </TextField>
          <TextField select fullWidth label='Model' value={form.model_id||''} onChange={e=>setForm({...form, model_id:Number(e.target.value)})} sx={{ my:1 }}>
            {models.map((m:any)=> <MenuItem key={m.id} value={m.id}>{m.name} ({m.model_id})</MenuItem>)}
          </TextField>
          <TextField select fullWidth label='Prompt' value={form.prompt_id||''} onChange={e=>setForm({...form, prompt_id:Number(e.target.value)})} sx={{ my:1 }}>
            {prompts.filter((p:any)=> p.task_type===form.task_type).map((p:any)=> <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </TextField>
          <TextField fullWidth type='number' label='Temperature (override)' value={form.temperature??''} onChange={e=>setForm({...form, temperature:Number(e.target.value)})} sx={{ my:1 }}/>
          <TextField fullWidth type='number' label='max_tokens (override)' value={form.max_tokens??''} onChange={e=>setForm({...form, max_tokens:Number(e.target.value)})} sx={{ my:1 }}/>
          <TextField fullWidth multiline minRows={8} label='Input text' value={form.text||''} onChange={e=>setForm({...form, text:e.target.value})} sx={{ my:1 }}/>
          <Button variant='contained' onClick={run}>Run</Button>
        </Grid>
        <Grid item xs={12} md={6}>
          <Paper variant='outlined' sx={{ p:2, bgcolor:'#111827', color:'#e5e7eb', minHeight:300 }}>
            <Typography variant='subtitle2' sx={{ mb:1 }}>Response</Typography>
            <pre style={{ whiteSpace:'pre-wrap' }}>{resp}</pre>
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
}
