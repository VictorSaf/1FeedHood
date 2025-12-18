import React, { useEffect, useState } from 'react';
import { api } from '../api';
import { Box, Button, Grid, Paper, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';

export default function InstrumentsPage(){
  const [rows, setRows] = useState<any[]>([]);
  const [file, setFile] = useState<File | null>(null);

  const load = async ()=>{
    const { data } = await api.get('/admin/instruments?limit=50');
    setRows(data);
  };
  useEffect(()=>{ load(); },[]);

  const upload = async ()=>{
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    await api.post('/admin/instruments/upload', fd, { headers: { 'Content-Type': 'multipart/form-data' }});
    setFile(null);
    load();
  };

  return (
    <Box>
      <Typography variant='h6' sx={{ mb:2 }}>Instruments</Typography>
      <Box sx={{ display:'flex', gap:1, alignItems:'center', mb:2 }}>
        <input type='file' accept='.csv' onChange={e=>setFile(e.target.files?.[0] || null)} />
        <Button variant='contained' onClick={upload} disabled={!file}>Upload CSV</Button>
        <Typography variant='body2' sx={{ color:'#9ca3af' }}>CSV headers: symbol,name,mic,isin,asset_class,exchange,country</Typography>
      </Box>
      <Paper variant='outlined'>
        <Table size='small'>
          <TableHead>
            <TableRow>
              <TableCell>Symbol</TableCell>
              <TableCell>MIC</TableCell>
              <TableCell>Name</TableCell>
              <TableCell>ISIN</TableCell>
              <TableCell>Asset Class</TableCell>
              <TableCell>Exchange</TableCell>
              <TableCell>Country</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r:any)=> (
              <TableRow key={r.id}>
                <TableCell>{r.symbol}</TableCell>
                <TableCell>{r.mic}</TableCell>
                <TableCell>{r.name}</TableCell>
                <TableCell>{r.isin}</TableCell>
                <TableCell>{r.asset_class}</TableCell>
                <TableCell>{r.exchange}</TableCell>
                <TableCell>{r.country}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Paper>
    </Box>
  );
}
