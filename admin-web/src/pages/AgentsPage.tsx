import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import {
  Box, Button, Card, CardContent, CardHeader, Dialog, DialogContent, DialogTitle,
  FormControl, Grid, InputLabel, MenuItem, Select, Stack, Switch, TextField, Typography,
  Autocomplete
} from '@mui/material';

export default function AgentsPage(){
  const [agents, setAgents] = useState<any[]>([]);
  const [configs, setConfigs] = useState<Record<string, any>>({});
  const [models, setModels] = useState<any[]>([]);
  const [prompts, setPrompts] = useState<any[]>([]);
  const [remoteModels, setRemoteModels] = useState<string[]>([]);
  const [recsMap, setRecsMap] = useState<Record<string, any[]>>({});
  const [testing, setTesting] = useState<{open:boolean, task?:string, text?:string, resp?:string}>({open:false});

  const load = async ()=>{
    const [a,c,m,p,rm,recs] = await Promise.all([
      api.get('/admin/agents'),
      api.get('/admin/agents/config'),
      api.get('/admin/models'),
      api.get('/admin/prompts'),
      api.get('/admin/ollama/models').catch(()=>({data:[]})),
      api.get('/admin/ollama/recommendations').catch(()=>({data:{}})),
    ]);
    setAgents(a.data||[]);
    setConfigs(c.data||{});
    setModels(m.data||[]);
    setPrompts(p.data||[]);
    setRemoteModels(Array.isArray(rm.data)? rm.data: []);
    setRecsMap(recs.data||{});
  };
  useEffect(()=>{ load(); },[]);

  const save = async (task:string)=>{
    const conf = configs[task] || {};
    await api.put(`/admin/agents/${task}`, {
      model_id: conf.model_id || null,
      prompt_id: conf.prompt_id || null,
      temperature: conf.temperature ?? null,
      max_tokens: conf.max_tokens ?? null,
      enabled: conf.enabled ?? true,
    });
    await load();
  };

  const isRecommended = (task:string, modelName:string)=> {
    const arr = recsMap?.[task] || [];
    return arr.some((r:any)=> r.name===modelName);
  };

  const recommendedEntry = (task:string)=> {
    const arr = recsMap?.[task] || [];
    if (!arr.length) return null;
    const installed = arr.find((r:any)=> r.installed);
    return installed || arr[0];
  };

  const addModelFromOllama = async (name:string, task:string)=>{
    if (!name) return;
    await api.post('/admin/models', { name, provider:'ollama', model_id:name });
    const { data } = await api.get('/admin/models');
    setModels(data||[]);
    const found = (data||[]).find((m:any)=> m.model_id===name);
    if (found){
      const conf = configs[task] || {};
      setConfigs({...configs, [task]: { ...conf, model_id: found.id } });
    }
  };

  const runTest = async ()=>{
    if (!testing.task || !testing.text) return;
    const conf = configs[testing.task] || {};
    const { data } = await api.post('/admin/test', {
      task_type: testing.task,
      text: testing.text,
      model_id: conf.model_id,
      prompt_id: conf.prompt_id,
      temperature: conf.temperature,
      max_tokens: conf.max_tokens,
    });
    setTesting(prev=> ({...prev, resp: data.response }));
  };

  const promptOptions = (task:string)=> prompts.filter((p:any)=> p.task_type===task);

  const humanSize = (n:number|null)=>{
    if (!n || n<=0) return '';
    const units=['B','KB','MB','GB']; let i=0; let v=n; while (v>=1024 && i<units.length-1){ v/=1024; i++; }
    return `${v.toFixed(1)} ${units[i]}`;
  };

  type Option = { type:'saved'|'ollama', id?:number, name:string, model_id?:string, size?:number|null };
  const optionsForTask = (task:string): Option[] => {
    const saved: Option[] = models.map((m:any)=> ({ type:'saved', id:m.id, name: `${m.name} (${m.model_id})`, model_id: m.model_id }));
    const o: Option[] = remoteModels.map((r:any)=> ({ type:'ollama', name: `${r.name}${r.size? ` • ${humanSize(r.size)}`:''}`, model_id: r.name, size: r.size }));
    return [...saved, ...o];
  };

  return (
    <Box>
      <Stack direction='row' spacing={1} alignItems='center' sx={{ mb:2 }}>
        <Typography variant='h6' sx={{ flexGrow:1 }}>Agents</Typography>
        <Button variant='outlined' onClick={async()=>{ await api.post('/admin/prompts/seed-defaults'); await load(); }}>Seed default prompts</Button>
      </Stack>
      <Grid container spacing={2}>
        {agents.map((a:any)=>{
          const conf = configs[a.task_type] || {};
          return (
            <Grid item xs={12} md={6} key={a.task_type}>
              <Card variant='outlined'>
                <CardHeader title={a.name} subheader={a.description} />
                <CardContent>
                  <Stack spacing={1.2}>
                    <Autocomplete
                      options={optionsForTask(a.task_type)}
                      groupBy={(o)=> o.type==='saved'? 'Saved models' : 'Available via Ollama'}
                      getOptionLabel={(o)=> o.name}
                      renderInput={(params)=> <TextField {...params} label='Model' />}
                      value={(()=>{
                        if (!conf.model_id) return null as any;
                        const match = optionsForTask(a.task_type).find(o=> o.type==='saved' && o.id===conf.model_id) ||
                                      optionsForTask(a.task_type).find(o=> o.type==='ollama' && o.model_id===conf.model_id);
                        return match || null;
                      })()}
                      onChange={async (_e, val)=>{
                        if (!val) return;
                        if (val.type==='saved' && val.id){
                          setConfigs({...configs, [a.task_type]: { ...conf, model_id: val.id }});
                        } else if (val.type==='ollama' && val.model_id){
                          await addModelFromOllama(val.model_id, a.task_type);
                        }
                      }}
                    />
                    {/* Recommendation hint */}
                    {recommendedEntry(a.task_type) && (
                      <Typography variant='body2' sx={{ color:'#9ca3af' }}>
                        Recommended: {recommendedEntry(a.task_type)!.name} — {recommendedEntry(a.task_type)!.reason}
                      </Typography>
                    )}
                    <FormControl fullWidth>
                      <InputLabel id={`${a.task_type}-prompt`}>Prompt</InputLabel>
                      <Select labelId={`${a.task_type}-prompt`} label='Prompt' value={conf.prompt_id||''} onChange={(e)=> setConfigs({...configs, [a.task_type]: { ...conf, prompt_id: Number(e.target.value)}})}>
                        {promptOptions(a.task_type).map((p:any)=> (<MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>))}
                      </Select>
                    </FormControl>
                    <TextField type='number' label='Temperature (override)' value={conf.temperature ?? ''} onChange={(e)=> setConfigs({...configs, [a.task_type]: { ...conf, temperature: e.target.value===''? null : Number(e.target.value)}})} />
                    <TextField type='number' label='max_tokens (override)' value={conf.max_tokens ?? ''} onChange={(e)=> setConfigs({...configs, [a.task_type]: { ...conf, max_tokens: e.target.value===''? null : Number(e.target.value)}})} />
                    <Stack direction='row' spacing={1} alignItems='center'>
                      <Switch checked={!!(conf.enabled ?? true)} onChange={(e)=> setConfigs({...configs, [a.task_type]: { ...conf, enabled: e.target.checked}})} />
                      <Typography variant='body2'>Enabled</Typography>
                    </Stack>
                    <Stack direction='row' spacing={1}>
                      <Button variant='contained' onClick={()=> save(a.task_type)}>Save</Button>
                      <Button variant='outlined' onClick={()=> setTesting({ open:true, task:a.task_type, text:'', resp:'' })}>Test</Button>
                      <Button onClick={async()=>{ await api.post(`/admin/agents/${a.task_type}/use-recommended`); await load(); }}>Use recommended</Button>
                      <Button variant='text' onClick={async()=>{
                        const rec = recommendedEntry(a.task_type);
                        if (!rec) return setTesting({ open:true, task:a.task_type, text:'', resp:'' });
                        // Open test modal prefilled for quick test with recommended (no save)
                        setTesting({ open:true, task:a.task_type, text:'', resp:'' });
                        // store rec in state by leveraging prompt_text via runTest when pressed
                      }}>Test with recommended</Button>
                    </Stack>
                  </Stack>
                </CardContent>
              </Card>
            </Grid>
          );
        })}
      </Grid>

      <Dialog open={testing.open} onClose={()=> setTesting({ open:false })} fullWidth maxWidth='md'>
        <DialogTitle>Test agent: {testing.task}</DialogTitle>
        <DialogContent>
          <TextField fullWidth multiline minRows={5} label='Input text' value={testing.text||''} onChange={(e)=> setTesting(prev=> ({...prev, text: e.target.value}))} sx={{ my:1 }} />
          <Stack direction='row' spacing={1}>
            <Button variant='contained' onClick={runTest}>Run</Button>
            {testing.resp && <Button onClick={()=> setTesting(prev=> ({...prev, resp:''}))}>Clear</Button>}
          </Stack>
          {testing.resp && (
            <Box sx={{ mt:2 }}>
              <Typography variant='subtitle2' sx={{ mb:1 }}>Response</Typography>
              <Box sx={{ p:2, bgcolor:'#0f172a', borderRadius:1, whiteSpace:'pre-wrap' }}>{testing.resp}</Box>
            </Box>
          )}
        </DialogContent>
      </Dialog>
    </Box>
  );
}
