/**
 * 图片生成 API 服务
 * 从 aitu 项目适配
 */

import { settingsManager } from './settings';

export interface GenerateImageOptions {
  size?: string;
  image?: string | string[];
  quality?: '1k' | '2k' | '4k';
}

export interface GenerateImageResponse {
  data: Array<{
    url?: string;
    b64_json?: string;
  }>;
}

/**
 * 调用图片生成 API
 */
export async function generateImage(
  prompt: string,
  options: GenerateImageOptions = {}
): Promise<GenerateImageResponse> {
  const config = settingsManager.getConfig();

  if (!config.apiKey) {
    throw new Error('请先配置 API Key');
  }

  // 根据API提供商设置不同的请求格式
  let headers: Record<string, string>;
  let data: Record<string, unknown>;

  if (config.baseUrl.includes('dashscope.aliyuncs.com')) {
    // DashScope API 格式
    headers = {
      'Authorization': `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
      'X-DashScope-Async': 'enable'  // 启用异步模式
    };

    data = {
      model: config.modelName || 'wan2.5-t2i-preview',
      input: {
        prompt: prompt
      },
      parameters: {
        size: options.size || '1024*1024',  // DashScope使用*号分隔尺寸
        n: 1  // 生成图片数量
      }
    };
  } else {
    // OpenAI 兼容格式
    headers = {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    };

    data = {
      model: config.modelName || 'deepseek-chat',
      prompt: prompt,
      response_format: 'url',
    };

    // size 参数
    if (options.size && options.size !== 'auto') {
      data.size = options.size;
    }

    // image 参数（参考图）
    if (options.image) {
      data.image = options.image;
    }

    // quality 参数
    if (options.quality) {
      data.quality = options.quality;
    }
  }

  // 根据不同的API提供商使用不同的端点
  let url = `${config.baseUrl}/v1/images/generations`;
  
  if (config.baseUrl.includes('dashscope.aliyuncs.com')) {
    // 如果是开发环境，使用代理路径
    if (import.meta.env.DEV) {
      url = '/api/dashscope';
    } else {
      // 生产环境使用完整的DashScope API端点
      url = `${config.baseUrl}/api/v1/services/aigc/text2image/image-synthesis`;
    }
  }

  console.log('[ImageAPI] Generating image with prompt:', prompt);
  console.log('[ImageAPI] Request URL:', url);
  console.log('[ImageAPI] Request headers:', headers);
  console.log('[ImageAPI] Request body:', data);

  const response = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(config.timeout || 600000),
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error('[ImageAPI] Request failed:', {
      status: response.status,
      statusText: response.statusText,
      url: url,
      headers: headers,
      body: data,
      error: errorText
    });
    throw new Error(`图片生成失败: ${response.status} - ${errorText}`);
  }

  const result = await response.json();
  console.log('[ImageAPI] Generation successful:', result);

  // 根据API提供商处理不同的响应格式
  if (config.baseUrl.includes('dashscope.aliyuncs.com')) {
    // DashScope API 响应格式
    if (result.output && result.output.task_status === 'SUCCEEDED' && result.output.results) {
      // 返回OpenAI兼容格式
      return {
        data: result.output.results.map((item: any) => ({
          url: item.url
        }))
      };
    } else if (result.output && result.output.task_status === 'PENDING') {
      // 异步任务已提交，需要轮询获取结果
      console.log('[ImageAPI] Task submitted, polling for result...');
      return await pollDashScopeTask(result.output.task_id, config);
    } else {
      throw new Error(`DashScope API错误: ${result.message || '未知错误'}`);
    }
  }

  return result;
}

/**
 * 轮询DashScope异步任务结果
 */
async function pollDashScopeTask(taskId: string, config: any): Promise<GenerateImageResponse> {
  const maxAttempts = 30; // 最大轮询次数
  const interval = 2000; // 轮询间隔2秒
  
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    await new Promise(resolve => setTimeout(resolve, interval));
    
    // 构建查询任务状态的URL - DashScope使用专门的查询端点
    let queryUrl = `${config.baseUrl}/api/v1/tasks/${taskId}`;
    if (import.meta.env.DEV) {
      queryUrl = `/api/dashscope/tasks/${taskId}`;
    }
    
    console.log(`[ImageAPI] Polling task ${taskId}, attempt ${attempt + 1}`);
    
    try {
      const response = await fetch(queryUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${config.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          task_id: taskId,
          model: config.modelName || 'wan2.5-t2i-preview'
        })
      });
      
      if (!response.ok) {
        throw new Error(`查询任务状态失败: ${response.status}`);
      }
      
      const result = await response.json();
      
      if (result.output) {
        switch (result.output.task_status) {
          case 'SUCCEEDED':
            console.log('[ImageAPI] Task completed successfully');
            // 返回OpenAI兼容格式
            return {
              data: result.output.results.map((item: any) => ({
                url: item.url
              }))
            };
          case 'FAILED':
            throw new Error(`任务执行失败: ${result.output.message || '未知错误'}`);
          case 'PENDING':
            // 继续轮询
            continue;
          default:
            throw new Error(`未知的任务状态: ${result.output.task_status}`);
        }
      }
    } catch (error) {
      console.error('[ImageAPI] Polling error:', error);
      if (attempt === maxAttempts - 1) {
        throw new Error(`轮询超时: ${error}`);
      }
    }
  }
  
  throw new Error('轮询超时，任务未在预期时间内完成');
}

/**
 * 将 File 转换为 base64 URL
 */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

/**
 * 压缩图片
 */
export async function compressImage(
  file: File,
  maxWidth: number = 1024,
  maxHeight: number = 1024,
  quality: number = 0.8
): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');

    img.onload = () => {
      let { width, height } = img;

      // 计算缩放比例
      if (width > maxWidth || height > maxHeight) {
        const ratio = Math.min(maxWidth / width, maxHeight / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }

      canvas.width = width;
      canvas.height = height;

      ctx?.drawImage(img, 0, 0, width, height);

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      resolve(dataUrl);
    };

    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}
