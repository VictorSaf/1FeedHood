import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { Box, Button, Dialog, DialogContent, DialogTitle, Grid, MenuItem, Switch, TextField, Typography, FormControlLabel, Chip, Stack, Tooltip } from '@mui/material';

const TASKS = ['summary','explanation','classification'];

export default function TasksPage(){
  const [rows, setRows] = useState<any[]>([]);
  const [models, setModels] = useState<any[]>([]);
  const [prompts, setPrompts] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<any>({ task_type:'summary', enabled:true });
  const [recs, setRecs] = useState<any[]>([]);

  const load = async ()=>{
    const [t,m,p] = await Promise.all([
      api.get('/admin/tasks'),
      api.get('/admin/models'),
      api.get('/admin/prompts'),
    ]);
    setRows(t.data); setModels(m.data); setPrompts(p.data);
  };
  const loadRecs = async (task: string)=>{
    try{
      const { data } = await api.get('/admin/ollama/recommendations');
      setRecs(Array.isArray(data?.[task]) ? data[task] : []);
    } catch { setRecs([]); }
  };
  useEffect(()=>{ load(); loadRecs('summary'); },[]);

  const save = async ()=>{
    if(form.id){ await api.put(`/admin/tasks/${form.id}`, form); } else { await api.post('/admin/tasks', form); }
    setOpen(false); setForm({ task_type:'summary', enabled:true }); load();
  };

  return (
    <Box>
      <Box sx={{ display:'flex', justifyContent:'space-between', alignItems:'center', mb:2 }}>
        <Typography variant='h6'>Tasks</Typography>
        <Button variant='contained' onClick={()=>{ setForm({ task_type:'summary', enabled:true }); setOpen(true); }}>Add</Button>
      </Box>
      <Grid container spacing={2}>
        {rows.map((r:any)=> (
          <Grid item xs={12} md={6} key={r.id}>
            <Box sx={{ p:2, border:'1px solid #333', borderRadius:2 }}>
              <Typography sx={{ fontWeight:600 }}>{r.task_type}</Typography>
              <Typography variant='body2'>Model: {r.model_name || r.model_id} · Prompt: {r.prompt_name || r.prompt_id}</Typography>
              <Typography variant='body2'>Temp: {r.temperature ?? '-'} · max_tokens: {r.max_tokens ?? '-'}</Typography>
              <FormControlLabel control={<Switch checked={!!r.enabled} />} label='Enabled' />
              <Button size='small' variant='outlined' onClick={()=>{ setForm(r); setOpen(true); }} sx={{ mt:1 }}>Edit</Button>
            </Box>
          </Grid>
        ))}
      </Grid>

      <Dialog open={open} onClose={()=>setOpen(false)} fullWidth maxWidth='sm'>
        <DialogTitle>{form.id? 'Edit Task':'Add Task'}</DialogTitle>
        <DialogContent>
          <TextField select fullWidth label='Task Type' value={form.task_type||'summary'} onChange={e=>{ const v = e.target.value; setForm({...form,task_type:v}); loadRecs(String(v)); }} sx={{ my:1 }}>
            {TASKS.map(x=> <MenuItem key={x} value={x}>{x}</MenuItem>)}
          </TextField>
          <TextField select fullWidth label='Model' value={form.model_id||''} onChange={e=>setForm({...form,model_id:Number(e.target.value)})} sx={{ my:1 }}>
            {models.map((m:any)=> <MenuItem key={m.id} value={m.id}>{m.name} ({m.model_id})</MenuItem>)}
          </TextField>
          {recs.length>0 && (
            <Box sx={{ my:1 }}>
              <Typography variant='body2' sx={{ color:'#9ca3af', mb:0.5 }}>Recommended for {form.task_type}</Typography>
              <Stack direction='row' spacing={1} flexWrap='wrap' useFlexGap>
                {recs.map((r:any)=> (
                  <Tooltip key={r.name} title={r.reason} arrow>
                    <Chip label={r.installed? `${r.name} • installed` : r.name} color={r.installed? 'success':'default'} variant={r.installed? 'filled':'outlined'} onClick={()=>{
                      // Set the Task mapping to an existing local model row if available, otherwise let the model choice be saved in model_configs
                      const match = models.find((m:any)=> m.model_id===r.name);
                      if (match) setForm({...form, model_id: match.id});
                    }} />
                  </Tooltip>
                ))}
              </Stack>
            </Box>
          )}
          <TextField select fullWidth label='Prompt' value={form.prompt_id||''} onChange={e=>setForm({...form,prompt_id:Number(e.target.value)})} sx={{ my:1 }}>
            {prompts.filter((p:any)=> p.task_type===form.task_type).map((p:any)=> <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </TextField>
          <TextField fullWidth type='number' label='Temperature (override)' value={form.temperature??''} onChange={e=>setForm({...form,temperature:Number(e.target.value)})} sx={{ my:1 }}/>
          <TextField fullWidth type='number' label='max_tokens (override)' value={form.max_tokens??''} onChange={e=>setForm({...form,max_tokens:Number(e.target.value)})} sx={{ my:1 }}/>
          <FormControlLabel control={<Switch checked={!!form.enabled} onChange={e=>setForm({...form,enabled:e.target.checked})} />} label='Enabled' />
          <Box sx={{ display:'flex', justifyContent:'flex-end', gap:1, my:1 }}>
            <Button onClick={()=>setOpen(false)}>Cancel</Button>
            <Button variant='contained' onClick={save}>Save</Button>
          </Box>
        </DialogContent>
      </Dialog>
    </Box>
  );
}
