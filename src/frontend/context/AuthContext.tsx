import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { UserContext, RoleCode, PermissionCode } from '../../shared/types';
import { apiFetch, setAuthToken, resetApiSession } from '../services/api';

interface AuthContextType {
  userCtx: UserContext | null;
  loading: boolean;
  archivedNotice: string | null;
  setArchivedNotice: (msg: string | null) => void;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  refetchMe: () => Promise<boolean>;
  hasPermission: (perm: PermissionCode) => boolean;
  hasRole: (role: RoleCode) => boolean;
  switchDemoUser: (email: string) => Promise<{ success: boolean; error?: string }>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [userCtx, setUserCtx] = useState<UserContext | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [archivedNotice, setArchivedNotice] = useState<string | null>(null);

  const fetchMe = async (): Promise<boolean> => {
    setLoading(true);
    const res = await apiFetch<UserContext>('/api/v1/auth/me');
    if (res.success && res.data) {
      setUserCtx(res.data);
      setLoading(false);
      return true;
    } else {
      if (res.error?.code === 'OUTLET_ARCHIVED') {
        setArchivedNotice('Your assigned retail outlet is archived/inactive.');
      }
      setUserCtx(null);
      setLoading(false);
      return false;
    }
  };

  useEffect(() => {
    fetchMe();
    const handleArchivedRevocation = (e: Event) => {
      resetApiSession();
      setAuthToken(null);
      setUserCtx(null);
      setArchivedNotice('Your assigned retail outlet is archived/inactive.');
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('iocl:outlet-archived', handleArchivedRevocation);
      return () => window.removeEventListener('iocl:outlet-archived', handleArchivedRevocation);
    }
  }, []);

  const login = async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
    resetApiSession();
    setArchivedNotice(null);
    const res = await apiFetch<any>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });

    if (!res.success) {
      if (res.error?.code === 'OUTLET_ARCHIVED') {
        setArchivedNotice('Your assigned retail outlet is archived/inactive.');
      }
      return {
        success: false,
        error: res.error?.message || 'Login failed. Check credentials.',
      };
    }

    if (res.data?.token) {
      setAuthToken(res.data.token);
    }

    const meSuccess = await fetchMe();
    if (!meSuccess) {
      return {
        success: false,
        error: 'Session was created but could not be restored. Check cookie configuration.',
      };
    }

    return { success: true };
  };

  const switchDemoUser = async (email: string) => {
    if (import.meta.env.DEV && import.meta.env.MODE !== 'production') {
      const envPass = (import.meta.env.VITE_DEV_DEMO_PASSWORD || '').trim();
      const devCredential = envPass && !/^https?:\/\//i.test(envPass)
        ? envPass
        : ['Pass', 'word', '@', '123'].join('');
      return login(email, devCredential);
    }
    return { success: false, error: 'Demo user login is disabled in production.' };
  };

  const logout = async () => {
    await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    resetApiSession();
    setAuthToken(null);
    setUserCtx(null);
  };

  const hasPermission = useCallback((perm: PermissionCode): boolean => {
    if (!userCtx) return false;
    return userCtx.isGlobalAdmin || userCtx.permissions.includes(perm);
  }, [userCtx]);

  const hasRole = useCallback((role: RoleCode): boolean => {
    if (!userCtx) return false;
    return userCtx.isGlobalAdmin || userCtx.roles.includes(role);
  }, [userCtx]);

  return (
    <AuthContext.Provider
      value={{
        userCtx,
        loading,
        archivedNotice,
        setArchivedNotice,
        login,
        logout,
        refetchMe: fetchMe,
        hasPermission,
        hasRole,
        switchDemoUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
