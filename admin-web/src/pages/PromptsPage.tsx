import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { Box, Button, Dialog, DialogTitle, DialogContent, Grid, MenuItem, TextField, Typography } from '@mui/material';

const TASKS = ['summary','explanation','classification'];

export default function PromptsPage(){
  const [rows, setRows] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<any>({ task_type:'summary', language:'en' });

  const load = async ()=> { const { data } = await api.get('/admin/prompts'); setRows(data); };
  useEffect(()=>{ load(); },[]);

  const save = async ()=>{
    if(form.id){ await api.put(`/admin/prompts/${form.id}`, form); } else { await api.post('/admin/prompts', form); }
    setOpen(false); setForm({ task_type:'summary', language:'en' }); load();
  };

  return (
    <Box>
      <Box sx={{ display:'flex', justifyContent:'space-between', alignItems:'center', mb:2 }}>
        <Typography variant='h6'>Prompts</Typography>
        <Button variant='contained' onClick={()=>{ setForm({ task_type:'summary', language:'en' }); setOpen(true); }}>Add</Button>
      </Box>
      <Grid container spacing={2}>
        {rows.map((r:any)=> (
          <Grid item xs={12} md={6} key={r.id}>
            <Box sx={{ p:2, border:'1px solid #333', borderRadius:2 }}>
              <Typography sx={{ fontWeight:600 }}>{r.name}</Typography>
              <Typography variant='body2'>Task: {r.task_type} · Lang: {r.language}</Typography>
              <Typography variant='body2' sx={{ whiteSpace:'pre-wrap', mt:1 }}>{r.template.slice(0,240)}{r.template.length>240?'…':''}</Typography>
              <Button size='small' variant='outlined' onClick={()=>{ setForm(r); setOpen(true); }} sx={{ mt:1 }}>Edit</Button>
            </Box>
          </Grid>
        ))}
      </Grid>

      <Dialog open={open} onClose={()=>setOpen(false)} fullWidth maxWidth='md'>
        <DialogTitle>{form.id? 'Edit Prompt':'Add Prompt'}</DialogTitle>
        <DialogContent>
          <TextField fullWidth label='Name' value={form.name||''} onChange={e=>setForm({...form,name:e.target.value})} sx={{ my:1 }}/>
          <TextField select fullWidth label='Task Type' value={form.task_type||'summary'} onChange={e=>setForm({...form,task_type:e.target.value})} sx={{ my:1 }}>
            {TASKS.map(x=> <MenuItem key={x} value={x}>{x}</MenuItem>)}
          </TextField>
          <TextField fullWidth label='Language' value={form.language||'en'} onChange={e=>setForm({...form,language:e.target.value})} sx={{ my:1 }}/>
          <TextField fullWidth multiline minRows={8} label='Template' value={form.template||''} onChange={e=>setForm({...form,template:e.target.value})} sx={{ my:1 }}/>
          <Box sx={{ display:'flex', justifyContent:'flex-end', gap:1, my:1 }}>
            <Button onClick={()=>setOpen(false)}>Cancel</Button>
            <Button variant='contained' onClick={save}>Save</Button>
          </Box>
        </DialogContent>
      </Dialog>
    </Box>
  );
}
