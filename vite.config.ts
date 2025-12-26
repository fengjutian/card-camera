import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    host: 'localhost',
    port: 5173,
    proxy: {
      '/api/dashscope': {
        target: 'https://dashscope.aliyuncs.com',
        changeOrigin: true,
        rewrite: (path) => {
          // 处理任务查询请求（包含任务ID）
          if (path.match(/\/api\/dashscope\/tasks\/[a-f0-9-]+$/)) {
            const taskId = path.split('/').pop();
            return `/api/v1/tasks/${taskId}`;
          }
          // 处理任务提交请求
          return path.replace(/^\/api\/dashscope/, '/api/v1/services/aigc/text2image/image-synthesis');
        },
        secure: false,
      }
    }
  },
})
