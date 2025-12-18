import React, { useState } from 'react';
import { AppBar, Toolbar, Typography, Tabs, Tab, Container, Box } from '@mui/material';
import SourcesPage from './pages/SourcesPage';
import ModelsPage from './pages/ModelsPage';
import PromptsPage from './pages/PromptsPage';
import TasksPage from './pages/TasksPage';
import TestPage from './pages/TestPage';
import InstrumentsPage from './pages/InstrumentsPage';
import SimulationPage from './pages/SimulationPage';
import AgentsPage from './pages/AgentsPage';
import SettingsPage from './pages/SettingsPage';

export default function App(){
  const [tab, setTab] = useState(0);
  return (
    <Box sx={{ minHeight:'100vh' }}>
      <AppBar position="static" elevation={0}>
        <Toolbar>
          <Typography variant="h6" sx={{ flexGrow:1 }}>FeedHood Admin</Typography>
        </Toolbar>
        <Tabs value={tab} onChange={(_,v)=>setTab(v)} textColor="inherit" indicatorColor="secondary" variant="scrollable" scrollButtons={false}>
          <Tab label="Sources" />
          <Tab label="Models" />
          <Tab label="Instruments" />
          <Tab label="Prompts" />
          <Tab label="Tasks" />
          <Tab label="Test" />
          <Tab label="Simulation" />
          <Tab label="Agents" />
          <Tab label="Settings" />
        </Tabs>
      </AppBar>
      <Container sx={{ py:3 }}>
        {tab===0 && <SourcesPage/>}
        {tab===1 && <ModelsPage/>}
        {tab===2 && <InstrumentsPage/>}
        {tab===3 && <PromptsPage/>}
        {tab===4 && <TasksPage/>}
        {tab===5 && <TestPage/>}
        {tab===6 && <SimulationPage/>}
        {tab===7 && <AgentsPage/>}
        {tab===8 && <SettingsPage/>}
      </Container>
    </Box>
  );
}
