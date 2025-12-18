import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api, API } from '../api';
import { alpha, Box, Button, Dialog, DialogContent, DialogTitle, Grid, IconButton, TextField, Typography, Switch, FormControlLabel, MenuItem, Paper, Stack, Chip, Divider, Select, InputLabel, FormControl, Checkbox, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Toolbar } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';

const EXTRACTORS = ['trafilatura','newspaper3k','playwright'];

// Backend status shape
interface StatusRow {
  id: number;
  name: string;
  domain?: string;
  status: 'ok'|'stale'|'failing'|'untested';
  last_tested_at?: string | null;
  last_ok_at?: string | null;
  last_error?: string | null;
  last_latency_ms?: number | null;
  last_text_len?: number | null;
  last_created_at?: string | null;
  fail_streak: number;
}

export default function SourcesPage(){
  const [rows, setRows] = useState<StatusRow[]>([]);
  const [filter, setFilter] = useState<'all'|'ok'|'stale'|'failing'|'untested'>('all');
  const [selected, setSelected] = useState<Record<number, boolean>>({});
  const [sseState, setSseState] = useState<'connecting'|'open'|'closed'>('connecting');
  const esRef = useRef<EventSource|null>(null);

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<any>({ enabled:true, fetch_interval_minutes:60, extractor:'trafilatura', js_enabled:false, mode:'rss', keywords:'' });
  const [libs, setLibs] = useState<any[]>([]);
  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [testUrl, setTestUrl] = useState('');
  const [testResult, setTestResult] = useState<any>(null);
  const [dlgTestResult, setDlgTestResult] = useState<any>(null);
  // discover state
  const [discoverQ, setDiscoverQ] = useState('');
  const [discoverRes, setDiscoverRes] = useState<any[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  // web search state
  const [webQ, setWebQ] = useState('');
  const [webSite, setWebSite] = useState<string>('');
  const [webRes, setWebRes] = useState<any[]>([]);
  const [webLoading, setWebLoading] = useState(false);
  // replace state
  const [replaceUrl, setReplaceUrl] = useState<string>('');
  // details dialog state
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsSource, setDetailsSource] = useState<any>(null);
  const [stats, setStats] = useState<any>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [loadingDetails, setLoadingDetails] = useState(false);
  // compare state
  const [cmpUrl, setCmpUrl] = useState('');
  const [cmpSel, setCmpSel] = useState<Record<string, boolean>>({ trafilatura:true, newspaper3k:true, playwright:true });
  const [cmpResults, setCmpResults] = useState<any[]|null>(null);

  const filteredRows = useMemo(()=> rows.filter(r => filter==='all' ? true : r.status===filter), [rows, filter]);

  // Real-time connection
  useEffect(()=>{
    let mounted = true;
    async function bootstrap(){
      try {
        const { data } = await api.get('/admin/sources/status');
        if (!mounted) return;
        setRows(data||[]);
      } catch {}
      const token = (import.meta as any).env?.VITE_ADMIN_TOKEN || '';
      const url = `${API}/admin/sources/events?token=${encodeURIComponent(token||'')}`;
      const es = new EventSource(url);
      esRef.current = es;
      setSseState('connecting');
      es.addEventListener('open', ()=> setSseState('open'));
      es.addEventListener('error', ()=> setSseState('closed'));
      es.addEventListener('snapshot', (ev:any)=>{
        try { const data = JSON.parse(ev.data); setRows(data||[]); } catch {}
      });
      es.addEventListener('source_status', (ev:any)=>{
        try {
          const item: StatusRow = JSON.parse(ev.data);
          setRows(prev => {
            const idx = prev.findIndex(p=>p.id===item.id);
            if (idx>=0) { const copy=[...prev]; copy[idx] = { ...copy[idx], ...item }; return copy; }
            return [item, ...prev];
          });
        } catch {}
      });
    }
    bootstrap();
    return ()=>{ mounted = false; if (esRef.current) esRef.current.close(); };
  },[]);

  const statusColor = (s: string)=> (s==='ok'? 'success' : s==='stale'? 'warning' : s==='untested'? 'default' : 'error');

  const loadAssistant = async ()=>{
    const [l, s] = await Promise.all([
      api.get('/admin/scraping/libs'),
      api.get('/admin/scraping/rss')
    ]);
    setLibs(l.data||[]);
    setSuggestions(s.data||[]);
  };
  useEffect(()=>{ loadAssistant(); },[]);

  const toggleSelect = (id: number)=> setSelected(prev=> ({ ...prev, [id]: !prev[id] }));
  const clearSelection = ()=> setSelected({});

  const openDetails = async (src: any)=>{
    setDetailsSource(src); setDetailsOpen(true); setLoadingDetails(true);
    try{
      const [st, hist] = await Promise.all([
        api.get(`/admin/sources/${src.id}/stats`),
        api.get(`/admin/sources/${src.id}/tests`, { params:{ limit: 100 } }),
      ]);
      setStats(st.data||{});
      setHistory(hist.data||[]);
      setCmpUrl('');
      setCmpResults(null);
    } finally { setLoadingDetails(false); }
  };
  const refreshStatus = async ()=>{
    try { const { data } = await api.get('/admin/sources/status'); setRows(data||[]); } catch {}
  }

  const save = async ()=>{
    if(form.id){
      await api.put(`/admin/sources/${form.id}`, form);
    } else {
      await api.post(`/admin/sources`, form);
    }
    setOpen(false); setForm({ enabled:true, fetch_interval_minutes:60, extractor:'trafilatura', js_enabled:false });
    await refreshStatus();
  }

  const remove = async (id:number)=>{
    await api.delete(`/admin/sources/${id}`);
  }

  const bulkDeleteFailing = async ()=>{
    const targets = filteredRows.filter(r=> r.status==='failing' && selected[r.id]).map(r=> r.id);
    for (const id of targets) { await api.delete(`/admin/sources/${id}`); }
    clearSelection();
  }

  return (
    <Box>
      <Box sx={{ display:'flex', justifyContent:'space-between', alignItems:'center', mb:2 }}>
        <Typography variant='h6'>Sources (live)</Typography>
        <Box sx={{ display:'flex', alignItems:'center', gap:1 }}>
          <Chip size='small' label={sseState==='open' ? 'LIVE' : sseState==='connecting' ? 'Connecting…' : 'Offline'} color={sseState==='open' ? 'success' : sseState==='connecting' ? 'warning' : 'default'} />
          <FormControl size='small' sx={{ minWidth:150 }}>
            <InputLabel id='filter'>Filter</InputLabel>
            <Select labelId='filter' label='Filter' value={filter} onChange={(e)=> setFilter(e.target.value as any)}>
              <MenuItem value='all'>All</MenuItem>
              <MenuItem value='failing'>Failing</MenuItem>
              <MenuItem value='stale'>Stale</MenuItem>
              <MenuItem value='ok'>OK</MenuItem>
              <MenuItem value='untested'>Untested</MenuItem>
            </Select>
          </FormControl>
          <Button variant='contained' onClick={()=>{ setForm({ enabled:true, fetch_interval_minutes:60, extractor:'trafilatura', js_enabled:false }); setOpen(true); }}>Add</Button>
        </Box>
      </Box>

      <TableContainer component={Paper} variant='outlined' sx={{ mb:2 }}>
        <Table size='small'>
          <TableHead>
            <TableRow>
              <TableCell width={36}></TableCell>
              <TableCell>Source</TableCell>
              <TableCell>Status</TableCell>
              <TableCell>Last test</TableCell>
              <TableCell align='right'>Latency</TableCell>
              <TableCell align='right'>Text len</TableCell>
              <TableCell align='right'>Actions</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {filteredRows.map(r=> (
              <TableRow key={r.id} sx={{ bgcolor: r.status==='failing' ? (theme)=> alpha(theme.palette.error.main, 0.15) : undefined }}>
                <TableCell><Checkbox size='small' checked={!!selected[r.id]} onChange={()=> toggleSelect(r.id)} /></TableCell>
                <TableCell>
                  <Stack direction='row' spacing={1} alignItems='center'>
                    {r.domain && <img src={`https://www.google.com/s2/favicons?domain=${r.domain}&sz=32`} width={16} height={16} alt='' style={{ borderRadius:4 }} />}
                    <Box>
                      <Typography sx={{ fontWeight:600 }}>{r.name}</Typography>
                      <Typography variant='body2' sx={{ color:'#9ca3af' }}>{r.domain||''}</Typography>
                    </Box>
                  </Stack>
                </TableCell>
                <TableCell><Chip size='small' label={r.status} color={statusColor(r.status) as any} variant='outlined' /></TableCell>
                <TableCell>
                  {r.last_created_at ? new Date(r.last_created_at).toLocaleString() : '-'}
                  {r.last_error && r.status==='failing' && (
                    <Typography variant='body2' sx={{ color:'#ef4444' }}>{String(r.last_error).slice(0,80)}{String(r.last_error).length>80?'…':''}</Typography>
                  )}
                </TableCell>
                <TableCell align='right'>{r.last_latency_ms!=null? `${r.last_latency_ms} ms`:'-'}</TableCell>
                <TableCell align='right'>{r.last_text_len!=null? r.last_text_len:'-'}</TableCell>
                <TableCell align='right'>
                  <Stack direction='row' spacing={1} justifyContent='flex-end'>
                    <Button size='small' variant='outlined' onClick={()=>{ setForm({ id:r.id, name:r.name, domain:r.domain, enabled:true }); setOpen(true); }}>Edit</Button>
                    <Button size='small' onClick={async()=>{ const { data } = await api.post(`/admin/sources/${r.id}/test`, {}); setTestResult(data); }}>Test</Button>
                    <Button size='small' onClick={()=>openDetails(r)}>Details</Button>
                    <IconButton size='small' onClick={()=>remove(r.id)}><DeleteIcon sx={{ color:'#ef4444' }}/></IconButton>
                  </Stack>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>

      <Toolbar disableGutters sx={{ gap:1, mb:2 }}>
        <Button size='small' variant='outlined' onClick={()=> setSelected(Object.fromEntries(filteredRows.map(r=> [r.id, true])))}>Select visible</Button>
        <Button size='small' onClick={clearSelection}>Clear</Button>
        <Button size='small' color='error' variant='contained' onClick={bulkDeleteFailing}>Delete failing</Button>
        <Box sx={{ flexGrow:1 }} />
        <Button size='small' variant='outlined' onClick={async()=>{ await api.post('/admin/sources/test-all', {}); }}>Test all</Button>
      </Toolbar>

      <Grid container spacing={2}>
        <Grid item xs={12} md={8}>
          <Paper variant='outlined' sx={{ p:2 }}>
            <Typography variant='h6' sx={{ mb:1 }}>Assistant</Typography>
            <Typography variant='subtitle2' sx={{ mb:1 }}>Recommended libraries</Typography>
            <Stack spacing={1} sx={{ mb:2 }}>
              {libs.map((lib:any)=> (
                <Box key={lib.key} sx={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                  <Box>
                    <Typography sx={{ fontWeight:600 }}>{lib.name}</Typography>
                    <Typography variant='body2' sx={{ color:'#9ca3af' }}>{lib.purpose} · {lib.pros}</Typography>
                  </Box>
                  <Chip label={lib.installed? 'installed':'not installed'} color={lib.installed? 'success':'default'} size='small' />
                </Box>
              ))}
            </Stack>
            <Divider sx={{ my:1 }} />
            <Typography variant='subtitle2' sx={{ mb:1 }}>Discover feeds</Typography>
            <Stack direction='row' spacing={1} sx={{ mb:1 }}>
              <TextField fullWidth size='small' label='Query or domain (e.g., reuters.com)' value={discoverQ} onChange={e=>setDiscoverQ(e.target.value)} />
              <Button size='small' variant='contained' disabled={discoverLoading || !discoverQ} onClick={async()=>{
                setDiscoverLoading(true);
                try { const { data } = await api.get('/admin/sources/discover', { params: { q: discoverQ } }); setDiscoverRes(data?.candidates||[]); }
                finally { setDiscoverLoading(false); }
              }}>{discoverLoading? 'Searching…':'Search'}</Button>
            </Stack>
            {discoverRes.length>0 && (
              <Stack spacing={1} sx={{ mb:2 }}>
                {discoverRes.slice(0,8).map((f:any, idx:number)=> (
                  <Box key={idx} sx={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                    <Box>
                      <Typography sx={{ fontWeight:600 }}>{f.feed_title || f.url}</Typography>
                      <Typography variant='body2' sx={{ color:'#9ca3af' }}>{f.site_url || ''} · {f.entry_count||0} entries · {f.ok? 'ok':'maybe'}</Typography>
                    </Box>
                    <Stack direction='row' spacing={1}>
                      <Button size='small' variant='outlined' onClick={()=> setTestUrl(f.url)}>Test</Button>
                      <Button size='small' onClick={async()=>{
                        await api.post('/admin/sources/quick-add', { name: f.feed_title || f.site_url || f.url, domain: (new URL(f.site_url||f.url)).hostname, rss_url: f.url, extractor: form.extractor, js_enabled: form.js_enabled, fetch_interval_minutes:60 });
                        await refreshStatus();
                      }}>Add</Button>
                    </Stack>
                  </Box>
                ))}
              </Stack>
            )}

            <Typography variant='subtitle2' sx={{ mb:1 }}>Web search (keywords)</Typography>
            <Stack direction='row' spacing={1} sx={{ mb:1 }}>
              <TextField fullWidth size='small' label='Keywords' value={webQ} onChange={e=>setWebQ(e.target.value)} />
              <FormControl size='small' sx={{ minWidth:180 }}>
                <InputLabel id='site'>Restrict site</InputLabel>
                <Select labelId='site' label='Restrict site' value={webSite} onChange={e=>setWebSite(e.target.value)}>
                  <MenuItem value=''>All</MenuItem>
                  <MenuItem value='yahoo'>Yahoo Finance</MenuItem>
                  <MenuItem value='google_finance'>Google Finance</MenuItem>
                </Select>
              </FormControl>
              <Button size='small' variant='contained' disabled={webLoading || !webQ} onClick={async()=>{
                setWebLoading(true);
                try { const { data } = await api.get('/admin/web/search', { params: { q: webQ, site: webSite||undefined } }); setWebRes(data?.results||[]); }
                finally { setWebLoading(false); }
              }}>{webLoading? 'Searching…':'Search'}</Button>
            </Stack>
            {webRes.length>0 && (
              <Stack spacing={1} sx={{ mb:2 }}>
                {webRes.slice(0,8).map((r:any, idx:number)=> (
                  <Box key={idx} sx={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                    <Box sx={{ minWidth:0 }}>
                      <Typography sx={{ fontWeight:600, whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{r.title}</Typography>
                      <Typography variant='body2' sx={{ color:'#9ca3af' }}>{r.domain} · {r.url}</Typography>
                    </Box>
                    <Stack direction='row' spacing={1}>
                      <Button size='small' variant='outlined' onClick={()=> setTestUrl(r.url)}>Probe</Button>
                      <Button size='small' onClick={async()=>{
                        // Try to discover feeds for the result's domain as a way to add a durable source
                        try{
                          const domain = (new URL(r.url)).hostname;
                          const { data } = await api.get('/admin/sources/discover', { params: { q: domain } });
                          const cand = (data?.candidates||[])[0];
                          if (cand?.url){
                            await api.post('/admin/sources/quick-add', { name: cand.feed_title || domain, domain, rss_url: cand.url, extractor: form.extractor, js_enabled: form.js_enabled, fetch_interval_minutes:60 });
                            await refreshStatus();
                          }
                        } catch(e) { /* ignore */ }
                      }}>Add via Discover</Button>
                    </Stack>
                  </Box>
                ))}
              </Stack>
            )}

            <Typography variant='subtitle2' sx={{ mb:1 }}>Try an RSS</Typography>
            <Stack spacing={1} sx={{ mb:1 }}>
              {suggestions.slice(0,6).map((f:any)=> (
                <Box key={f.url} sx={{ display:'flex', justifyContent:'space-between', alignItems:'center' }}>
                  <Box>
                    <Typography sx={{ fontWeight:600 }}>{f.name}</Typography>
                    <Typography variant='body2' sx={{ color:'#9ca3af' }}>{f.domain} · {f.category}</Typography>
                  </Box>
                  <Stack direction='row' spacing={1}>
                    <Button size='small' variant='outlined' onClick={()=> setTestUrl(f.url)}>Test</Button>
                    <Button size='small' onClick={async()=>{
                      await api.post('/admin/sources/quick-add', { name:f.name, domain:f.domain, rss_url:f.url, extractor: form.extractor, js_enabled: form.js_enabled, fetch_interval_minutes:60 });
                      await refreshStatus();
                    }}>Add</Button>
                  </Stack>
                </Box>
              ))}
            </Stack>
            <TextField fullWidth size='small' label='Test URL' value={testUrl} onChange={e=>setTestUrl(e.target.value)} sx={{ my:1 }} />
            <Stack direction='row' spacing={1} alignItems='center'>
              <FormControl size='small' sx={{ minWidth:160 }}>
                <InputLabel id='ass-ext'>Extractor</InputLabel>
                <Select labelId='ass-ext' label='Extractor' value={form.extractor} onChange={e=>setForm({...form, extractor:e.target.value})}>
                  {['trafilatura','newspaper3k','playwright'].map(x=> <MenuItem key={x} value={x}>{x}</MenuItem>)}
                </Select>
              </FormControl>
              <FormControlLabel control={<Switch checked={!!form.js_enabled} onChange={e=>setForm({...form, js_enabled:e.target.checked})}/>} label='JS' />
              <Button size='small' variant='contained' onClick={async()=>{
                if (!testUrl) return;
                const { data } = await api.post('/admin/sources/test', { url:testUrl, extractor: form.extractor, js_enabled: form.js_enabled });
                setTestResult(data);
              }}>Run test</Button>
            </Stack>
            {testResult && (
              <Box sx={{ mt:1 }}>
                <Typography variant='body2' sx={{ color:'#9ca3af' }}>Extractor used: {testResult.extractor_used} · Lang: {testResult.language||'-'} · Text len: {testResult.text_len}</Typography>
                <Paper variant='outlined' sx={{ p:1, mt:1, maxHeight:200, overflow:'auto', bgcolor:'#0f172a' }}>
                  <Typography variant='body2' sx={{ whiteSpace:'pre-wrap' }}>{testResult.snippet}</Typography>
                </Paper>
              </Box>
            )}
          </Paper>
        </Grid>
      </Grid>

      <Dialog open={open} onClose={()=>setOpen(false)} fullWidth maxWidth='sm'>
        <DialogTitle>{form.id? 'Edit Source':'Add Source'}</DialogTitle>
        <DialogContent>
          <TextField fullWidth label='Name' value={form.name||''} onChange={e=>setForm({...form,name:e.target.value})} sx={{ my:1 }}/>
          <TextField fullWidth label='Domain' value={form.domain||''} onChange={e=>setForm({...form,domain:e.target.value})} sx={{ my:1 }}/>
          <TextField select fullWidth label='Mode' value={form.mode||'rss'} onChange={e=>setForm({...form,mode:e.target.value})} sx={{ my:1 }}>
            {['rss','custom'].map(x=> <MenuItem key={x} value={x}>{x}</MenuItem>)}
          </TextField>
          {form.mode==='custom' && (
            <TextField fullWidth label='Keywords' value={form.keywords||''} onChange={e=>setForm({...form,keywords:e.target.value})} sx={{ my:1 }}/>
          )}
          <TextField fullWidth label='RSS URL' value={form.rss_url||''} onChange={e=>setForm({...form,rss_url:e.target.value})} sx={{ my:1 }}/>
          <TextField select fullWidth label='Extractor' value={form.extractor||'trafilatura'} onChange={e=>setForm({...form,extractor:e.target.value})} sx={{ my:1 }}>
            {EXTRACTORS.map(x=> <MenuItem key={x} value={x}>{x}</MenuItem>)}
          </TextField>
          <TextField fullWidth type='number' label='Interval (minutes)' value={form.fetch_interval_minutes||60} onChange={e=>setForm({...form,fetch_interval_minutes:Number(e.target.value)})} sx={{ my:1 }}/>
          <FormControlLabel control={<Switch checked={!!form.enabled} onChange={e=>setForm({...form,enabled:e.target.checked})}/>} label='Enabled' />
          <FormControlLabel control={<Switch checked={!!form.js_enabled} onChange={e=>setForm({...form,js_enabled:e.target.checked})}/>} label='Enable JS (Playwright)' />
          <TextField fullWidth label='Language Pref' value={form.language_pref||''} onChange={e=>setForm({...form,language_pref:e.target.value})} sx={{ my:1 }}/>
          <TextField fullWidth label='Category Pref' value={form.category_pref||''} onChange={e=>setForm({...form,category_pref:e.target.value})} sx={{ my:1 }}/>
          <TextField fullWidth multiline minRows={3} label='Notes' value={form.notes||''} onChange={e=>setForm({...form,notes:e.target.value})} sx={{ my:1 }}/>
          <Box sx={{ display:'flex', justifyContent:'space-between', alignItems:'center', gap:1, my:1 }}>
            <Box>
              <Button size='small' variant='outlined' onClick={async()=>{
                if (form.id){
                  const { data } = await api.post(`/admin/sources/${form.id}/test`, {});
                  setDlgTestResult(data);
                  await refreshStatus();
                } else if (form.rss_url) {
                  const { data } = await api.post('/admin/sources/test', { url:form.rss_url, extractor: form.extractor, js_enabled: form.js_enabled });
                  setDlgTestResult(data);
                }
              }}>Test now</Button>
            </Box>
            <Box>
              <Button onClick={()=>setOpen(false)}>Cancel</Button>
              <Button variant='contained' onClick={save} sx={{ ml:1 }}>Save</Button>
            </Box>
          </Box>
          {dlgTestResult && (
            <Box sx={{ mt:1 }}>
              <Typography variant='body2' sx={{ color:'#9ca3af' }}>Extractor used: {dlgTestResult.extractor_used} · Lang: {dlgTestResult.language||'-'} · Text len: {dlgTestResult.text_len}</Typography>
              <Paper variant='outlined' sx={{ p:1, mt:1, maxHeight:200, overflow:'auto', bgcolor:'#0f172a' }}>
                <Typography variant='body2' sx={{ whiteSpace:'pre-wrap' }}>{dlgTestResult.snippet}</Typography>
              </Paper>
            </Box>
          )}
        </DialogContent>
      </Dialog>
      {/* Details Dialog */}
      <Dialog open={detailsOpen} onClose={()=>setDetailsOpen(false)} fullWidth maxWidth='md'>
        <DialogTitle>Source details{detailsSource? ` — ${detailsSource.name}`:''}</DialogTitle>
        <DialogContent>
          {loadingDetails ? (
            <Typography sx={{ my:1, color:'#9ca3af' }}>Loading…</Typography>
          ) : (
            <Grid container spacing={2} sx={{ mt:0 }}>
              <Grid item xs={12} md={5}>
                <Paper variant='outlined' sx={{ p:2 }}>
                  <Typography variant='subtitle1' sx={{ mb:1 }}>7‑day stats</Typography>
                  {stats ? (
                    <Stack spacing={0.75}>
                      <Typography variant='body2'>Total tests: {stats.total ?? 0}</Typography>
                      <Typography variant='body2'>OK: {stats.ok_count ?? 0} · Rate: {stats.total? Math.round(((stats.ok_count||0)/stats.total)*100):0}%</Typography>
                      <Typography variant='body2'>Avg latency: {stats.avg_latency_ms? Math.round(stats.avg_latency_ms):'-'} ms</Typography>
                      <Typography variant='body2'>Avg text length: {stats.avg_text_len? Math.round(stats.avg_text_len):'-'}</Typography>
                      <Typography variant='body2'>First: {stats.first_dt? new Date(stats.first_dt).toLocaleString(): '-'}</Typography>
                      <Typography variant='body2'>Last: {stats.last_dt? new Date(stats.last_dt).toLocaleString(): '-'}</Typography>
                    </Stack>
                  ) : (
                    <Typography variant='body2' sx={{ color:'#9ca3af' }}>No stats.</Typography>
                  )}
                </Paper>
                <Paper variant='outlined' sx={{ p:2, mt:2 }}>
                  <Typography variant='subtitle1' sx={{ mb:1 }}>Compare extractors</Typography>
                  <TextField fullWidth size='small' label='Article URL' value={cmpUrl} onChange={e=>setCmpUrl(e.target.value)} sx={{ mb:1 }} />
                  <Stack direction='row' spacing={1} sx={{ mb:1 }}>
                    {EXTRACTORS.map(ex=> (
                      <FormControlLabel key={ex} control={<Checkbox size='small' checked={!!cmpSel[ex]} onChange={e=>setCmpSel(s=>({ ...s, [ex]: e.target.checked }))} />} label={ex} />
                    ))}
                  </Stack>
                  <Button size='small' variant='contained' onClick={async()=>{
                    if (!detailsSource || !cmpUrl) return;
                    const list = EXTRACTORS.filter(x=> cmpSel[x]);
                    const { data } = await api.post(`/admin/sources/${detailsSource.id}/tests/compare`, { url: cmpUrl, extractors: list.join(',') });
                    setCmpResults(data||[]);
                  }}>Run</Button>
                  {Array.isArray(cmpResults) && (
                    <Stack spacing={1} sx={{ mt:1 }}>
                      {cmpResults.map((r:any, idx:number)=> (
                        <Paper key={idx} variant='outlined' sx={{ p:1.25, bgcolor:'#0f172a' }}>
                          <Stack direction='row' spacing={1} alignItems='center' sx={{ mb:0.5 }}>
                            <Chip size='small' label={r.extractor} />
                            <Chip size='small' label={`${r.latency_ms||'-'} ms`} />
                            <Chip size='small' label={`len ${r.text_len||0}`} />
                            {r.language && <Chip size='small' label={r.language} />}
                            <Chip size='small' label={r.ok? 'ok':'fail'} color={r.ok? 'success':'default'} />
                          </Stack>
                          {r.snippet && <Typography variant='body2' sx={{ whiteSpace:'pre-wrap', color:'#e5e7eb' }}>{String(r.snippet).slice(0,300)}{String(r.snippet||'').length>300?'…':''}</Typography>}
                          {r.error && <Typography variant='body2' sx={{ color:'#ef4444' }}>{r.error}</Typography>}
                        </Paper>
                      ))}
                    </Stack>
                  )}
                </Paper>
              </Grid>
              <Grid item xs={12} md={7}>
                <Paper variant='outlined' sx={{ p:2 }}>
                  <Typography variant='subtitle1' sx={{ mb:1 }}>Recent tests</Typography>
                  <Box sx={{ maxHeight: 420, overflow:'auto' }}>
                    {history.length? history.map((t:any)=> (
                      <Box key={t.id} sx={{ display:'grid', gridTemplateColumns:'minmax(120px,1fr) 70px 100px 60px 80px 1fr', gap:1, py:0.75, borderBottom:'1px solid #1f2937' }}>
                        <Typography variant='body2' sx={{ color:'#9ca3af' }}>{new Date(t.created_at).toLocaleString()}</Typography>
                        <Typography variant='body2' sx={{ color: t.ok? '#10b981':'#ef4444' }}>{t.ok? 'OK':'FAIL'}</Typography>
                        <Typography variant='body2'>{t.extractor||'-'}</Typography>
                        <Typography variant='body2'>{t.language||'-'}</Typography>
                        <Typography variant='body2'>{t.latency_ms!=null? `${t.latency_ms} ms`:'-'}</Typography>
                        <Typography variant='body2' sx={{ overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{t.url||t.error||''}</Typography>
                      </Box>
                    )) : (
                      <Typography variant='body2' sx={{ color:'#9ca3af' }}>No test history.</Typography>
                    )}
                  </Box>
                </Paper>
              </Grid>
            </Grid>
          )}
        </DialogContent>
      </Dialog>
    </Box>
  );
}
