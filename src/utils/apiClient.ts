// utils/apiClient.ts
import { toast } from 'react-hot-toast';

class ApiClient {
  private baseUrl: string;
  private token: string | null;

  constructor() {
    // Vite exposes env variables via import.meta.env
    this.baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
    this.token = localStorage.getItem('token');
  }

  private getHeaders(includeAuth = true) {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (includeAuth && this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    return headers;
  }

  async request<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
    const url = `${this.baseUrl}${endpoint}`;
    const config: RequestInit = {
      headers: this.getHeaders(Object.prototype.hasOwnProperty.call(options.headers || {}, 'Authorization')),
      ...options,
    };

    try {
      const response = await fetch(url, config);
      const data = await response.json();

      if (!response.ok) {
        const error = new Error(data.message || 'An error occurred');
        error.name = `${response.status}`;
        throw error;
      }

      return data;
    } catch (error: unknown) {
      const err = error as Error & { name?: string };
      if (err.name === '401') {
        // Handle unauthorized access - possibly redirect to login
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.href = '/login';
      }

      const errorMessage = err.message || 'An error occurred';
      toast.error(errorMessage);
      throw err;
    }
  }

  setToken(token: string | null) {
    this.token = token;
    if (token) {
      localStorage.setItem('token', token);
    } else {
      localStorage.removeItem('token');
    }
  }

  getToken() {
    return this.token;
  }
}

export const apiClient = new ApiClient();
