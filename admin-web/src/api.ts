import axios from 'axios';

export const API = import.meta.env.VITE_API_URL || 'http://localhost:3000';

export const api = axios.create({ baseURL: API, headers: { 'Content-Type':'application/json' }});

const ADMIN_TOKEN = import.meta.env.VITE_ADMIN_TOKEN as string | undefined;
api.interceptors.request.use((config)=>{
  if (ADMIN_TOKEN) config.headers['X-Admin-Token'] = ADMIN_TOKEN;
  return config;
});
