// This module replaces the real authentication store ONLY in the synthetic build.
import { create } from 'zustand';
export const useAuthStore = create<any>(() => ({
  user: { id: 'synthetic', name: 'Demo', email: '', avatar: '' }, token: null,
  subsonic_user: 'demo', subsonic_pass: '', accountScope: 'synthetic-demo',
  isAuthenticated: true, isLoading: false, error: null,
  checkSession: async () => {}, logout: async () => {},
  login: async () => false, loginManual: async () => false, setUser: () => {},
}));
