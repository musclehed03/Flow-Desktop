import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import '../../lib/i18n';
import { VisualizerCanvas } from './VisualizerCanvas';
import { VISUALIZER_DEFAULT } from '../../lib/audio/visualizer';
import { SETTINGS } from '../../lib/settings/schema';
import { useAppSettingsStore } from '../../store/useAppSettingsStore';
import { useMusicPlayerStore } from '../../store/useMusicPlayerStore';
const { createVisualizer, read } = vi.hoisted(()=>({createVisualizer:vi.fn(),read:vi.fn()}));
vi.mock('butterchurn',()=>({default:{default:{createVisualizer}}}));
vi.mock('butterchurn-presets',()=>({default:{getPresets:()=>({'Fixture':{}})}}));
vi.mock('../../lib/audio/musicAudioEngine',()=>({musicAudioEngine:{getAnalyser:()=>{
  const ctx: Record<string, unknown> = { currentTime: 0 };
  ctx.createGain = () => ({ gain: { value: 0, setTargetAtTime: () => {} }, connect: () => {}, disconnect: () => {}, context: ctx });
  return { getByteFrequencyData: read, getByteTimeDomainData: read, connect: () => {}, disconnect: () => {}, context: ctx };
}}}));
it('uses one static canvas frame under Safe Motion and never starts MilkDrop or samples live motion', async()=>{
  (globalThis as Record<string,unknown>).IS_REACT_ACT_ENVIRONMENT=true;
  const original=useAppSettingsStore.getState().values;
  useAppSettingsStore.setState({values:{...original,[SETTINGS.SAFE_MOTION_ENABLED]:'true'}});
  const drawing={fillRect:vi.fn(),beginPath:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),stroke:vi.fn(),arc:vi.fn(),fill:vi.fn()};
  const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(drawing as unknown as CanvasRenderingContext2D);
  const pending: FrameRequestCallback[]=[];vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{pending.push(callback);return pending.length;});vi.stubGlobal('cancelAnimationFrame',vi.fn());
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(VisualizerCanvas,{config:{...VISUALIZER_DEFAULT,enabled:true,family:'feedback'}})));
    await act(async()=>pending[0]!(0));
    expect(read).not.toHaveBeenCalled();expect(createVisualizer).not.toHaveBeenCalled();
    expect(host.querySelector('canvas')?.dataset.effectiveFps).toBe('0');expect(drawing.fillRect).toHaveBeenCalled();
  }finally{await act(async()=>root.unmount());host.remove();context.mockRestore();vi.unstubAllGlobals();useAppSettingsStore.setState({values:original});}
});
it('replaces a failed WebGL canvas before drawing the fallback frame', async()=>{
  (globalThis as Record<string,unknown>).IS_REACT_ACT_ENVIRONMENT=true;
  const original=useAppSettingsStore.getState().values;
  const { useVisualizerUi }=await import('../../lib/useVisualizer');
  const previousConsent=useVisualizerUi.getState().consented;
  const previousPlaying=useMusicPlayerStore.getState().isPlaying;
  useVisualizerUi.setState({consented:true});
  useMusicPlayerStore.setState({isPlaying:true});
  useAppSettingsStore.setState({values:{...original,[SETTINGS.SAFE_MOTION_ENABLED]:'false'}});
  const drawing={fillRect:vi.fn(),beginPath:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),stroke:vi.fn(),arc:vi.fn(),fill:vi.fn()};
  let failedCanvas: HTMLCanvasElement | undefined;
  createVisualizer.mockImplementation((_audio: unknown, element: HTMLCanvasElement)=>{failedCanvas=element;throw new Error('WebGL unavailable');});
  const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(function(this:HTMLCanvasElement){
    return this===failedCanvas ? null : drawing as unknown as CanvasRenderingContext2D;
  });
  const pending:FrameRequestCallback[]=[];
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{pending.push(callback);return pending.length;});
  vi.stubGlobal('cancelAnimationFrame',vi.fn());
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(VisualizerCanvas,{config:{...VISUALIZER_DEFAULT,enabled:true,family:'feedback'}})));
    expect(failedCanvas).toBeDefined();
    expect(host.querySelector('canvas')).not.toBe(failedCanvas);
    await act(async()=>pending[pending.length-1]!(0));
    expect(drawing.fillRect).toHaveBeenCalled();
    expect(host.querySelector('canvas')?.dataset.effectiveFps).toBe(String(VISUALIZER_DEFAULT.fps));
  }finally{
    await act(async()=>root.unmount());host.remove();context.mockRestore();vi.unstubAllGlobals();
    createVisualizer.mockReset();useVisualizerUi.setState({consented:previousConsent});
    useMusicPlayerStore.setState({isPlaying:previousPlaying});
    useAppSettingsStore.setState({values:original});
  }
});

it('renders MilkDrop straight into the visible GL canvas at a capped size (no offscreen composite)', async()=>{
  (globalThis as Record<string,unknown>).IS_REACT_ACT_ENVIRONMENT=true;
  const original=useAppSettingsStore.getState().values;
  const { useVisualizerUi }=await import('../../lib/useVisualizer');
  const previousConsent=useVisualizerUi.getState().consented;
  const previousPlaying=useMusicPlayerStore.getState().isPlaying;
  useVisualizerUi.setState({consented:true});
  useMusicPlayerStore.setState({isPlaying:true});
  useAppSettingsStore.setState({values:{...original,[SETTINGS.SAFE_MOTION_ENABLED]:'false',[SETTINGS.REDUCED_FLASH_ENABLED]:'false'}});
  read.mockImplementation((array: Uint8Array)=>array.fill(200));
  const render=vi.fn();
  let glElement: HTMLCanvasElement | undefined;
  let glOptions: { width: number; height: number } | undefined;
  createVisualizer.mockImplementation((_audio: unknown, element: HTMLCanvasElement, options: { width: number; height: number })=>{
    glElement=element; glOptions=options;
    return { render, setRendererSize: vi.fn(), connectAudio: vi.fn(), loadPreset: vi.fn(), disconnectAudio: vi.fn() };
  });
  const drawing={fillRect:vi.fn(),beginPath:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),stroke:vi.fn(),arc:vi.fn(),fill:vi.fn()};
  const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(drawing as unknown as CanvasRenderingContext2D);
  const pending:FrameRequestCallback[]=[];
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{pending.push(callback);return pending.length;});
  vi.stubGlobal('cancelAnimationFrame',vi.fn());
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(VisualizerCanvas,{config:{...VISUALIZER_DEFAULT,enabled:true,family:'feedback',fps:60}})));
    // The renderer got the canvas that lives in the document (the GL
    // overlay), not a detached offscreen canvas, and its backing size is
    // capped no matter how large the surface is.
    expect(glElement).toBeDefined();
    expect(host.contains(glElement!)).toBe(true);
    expect(glElement!.dataset.visualizerGl).toBe('true');
    expect(glOptions!.width).toBeLessThanOrEqual(960);
    expect(glOptions!.height).toBeLessThanOrEqual(540);
    // The renderer arrives async; until it does, the 2D fallback draws.
    // Once it lands, frames go straight to the GL canvas.
    for (let t=0; t<=400 && !render.mock.calls.length; t+=40) {
      await act(async()=>pending.shift()!(t));
    }
    expect(render).toHaveBeenCalled();
    // The 2D composite path (drawMirroredImage) is gone: once MilkDrop
    // owns the stage, the 2D canvas stops drawing entirely.
    const fallbackDraws = drawing.fillRect.mock.calls.length;
    await act(async()=>pending.shift()!(440));
    await act(async()=>pending.shift()!(480));
    expect(drawing.fillRect.mock.calls.length).toBe(fallbackDraws);
  }finally{
    await act(async()=>root.unmount());host.remove();context.mockRestore();vi.unstubAllGlobals();read.mockReset();createVisualizer.mockReset();
    useVisualizerUi.setState({consented:previousConsent});useMusicPlayerStore.setState({isPlaying:previousPlaying});useAppSettingsStore.setState({values:original});
  }
});

it('idle-sleeps analyser reads after sustained silence and polls only twice per second', async()=>{
  vi.useFakeTimers();
  (globalThis as Record<string,unknown>).IS_REACT_ACT_ENVIRONMENT=true;
  const original=useAppSettingsStore.getState().values;
  const { useVisualizerUi }=await import('../../lib/useVisualizer');
  const previousConsent=useVisualizerUi.getState().consented;
  const previousPlaying=useMusicPlayerStore.getState().isPlaying;
  useVisualizerUi.setState({consented:true});
  useMusicPlayerStore.setState({isPlaying:true});
  useAppSettingsStore.setState({values:{...original,[SETTINGS.SAFE_MOTION_ENABLED]:'false',[SETTINGS.REDUCED_FLASH_ENABLED]:'false'}});
  read.mockImplementation((array: Uint8Array)=>array.fill(0));
  const drawing={fillRect:vi.fn(),beginPath:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),stroke:vi.fn(),arc:vi.fn(),fill:vi.fn()};
  const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(drawing as unknown as CanvasRenderingContext2D);
  const pending:FrameRequestCallback[]=[];
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{pending.push(callback);return pending.length;});
  vi.stubGlobal('cancelAnimationFrame',vi.fn());
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(VisualizerCanvas,{config:{...VISUALIZER_DEFAULT,enabled:true}})));
    await act(async()=>pending.shift()!(0));
    await act(async()=>pending.shift()!(1600));
    expect(host.querySelector('canvas')?.dataset.idle).toBe('true');
    expect(host.querySelector('canvas')?.dataset.effectiveFps).toBe('0');
    const readsAtSleep=read.mock.calls.length;
    await act(async()=>vi.advanceTimersByTime(499));
    expect(pending).toHaveLength(0);
    await act(async()=>vi.advanceTimersByTime(1));
    expect(pending).toHaveLength(1);
    await act(async()=>pending.shift()!(2100));
    expect(read.mock.calls.length).toBe(readsAtSleep+2);
  }finally{
    await act(async()=>root.unmount());host.remove();context.mockRestore();vi.unstubAllGlobals();vi.useRealTimers();read.mockReset();
    useVisualizerUi.setState({consented:previousConsent});useMusicPlayerStore.setState({isPlaying:previousPlaying});useAppSettingsStore.setState({values:original});
  }
});

it('does not schedule analyser work while the canvas is offscreen', async()=>{
  (globalThis as Record<string,unknown>).IS_REACT_ACT_ENVIRONMENT=true;
  const original=useAppSettingsStore.getState().values;
  const { useVisualizerUi }=await import('../../lib/useVisualizer');
  const previousConsent=useVisualizerUi.getState().consented;
  const previousPlaying=useMusicPlayerStore.getState().isPlaying;
  useVisualizerUi.setState({consented:true});useMusicPlayerStore.setState({isPlaying:true});
  useAppSettingsStore.setState({values:{...original,[SETTINGS.SAFE_MOTION_ENABLED]:'false',[SETTINGS.REDUCED_FLASH_ENABLED]:'false'}});
  const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue({fillRect:vi.fn()} as unknown as CanvasRenderingContext2D);
  const pending:FrameRequestCallback[]=[];
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{pending.push(callback);return pending.length;});
  vi.stubGlobal('cancelAnimationFrame',vi.fn());
  class OffscreenObserver {
    constructor(private callback: IntersectionObserverCallback) {}
    observe(target: Element) { this.callback([{ isIntersecting:false, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver); }
    disconnect() {}
  }
  vi.stubGlobal('IntersectionObserver',OffscreenObserver);
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(VisualizerCanvas,{config:{...VISUALIZER_DEFAULT,enabled:true}})));
    expect(pending).toHaveLength(0);expect(read).not.toHaveBeenCalled();
    expect(host.querySelector('canvas')?.dataset.idle).toBe('true');
  }finally{
    await act(async()=>root.unmount());host.remove();context.mockRestore();vi.unstubAllGlobals();read.mockReset();
    useVisualizerUi.setState({consented:previousConsent});useMusicPlayerStore.setState({isPlaying:previousPlaying});useAppSettingsStore.setState({values:original});
  }
});

it('applies a config change live without tearing down the loop (fixes batch #6)', async()=>{
  (globalThis as Record<string,unknown>).IS_REACT_ACT_ENVIRONMENT=true;
  const original=useAppSettingsStore.getState().values;
  const { useVisualizerUi }=await import('../../lib/useVisualizer');
  const previousConsent=useVisualizerUi.getState().consented;
  const previousPlaying=useMusicPlayerStore.getState().isPlaying;
  useVisualizerUi.setState({consented:true});
  useMusicPlayerStore.setState({isPlaying:true});
  useAppSettingsStore.setState({values:{...original,[SETTINGS.SAFE_MOTION_ENABLED]:'false',[SETTINGS.REDUCED_FLASH_ENABLED]:'false'}});
  const drawing={fillRect:vi.fn(),beginPath:vi.fn(),moveTo:vi.fn(),lineTo:vi.fn(),stroke:vi.fn(),arc:vi.fn(),fill:vi.fn()};
  const context=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(drawing as unknown as CanvasRenderingContext2D);
  const pending:FrameRequestCallback[]=[];
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{pending.push(callback);return pending.length;});
  vi.stubGlobal('cancelAnimationFrame',vi.fn());
  const host=document.createElement('div');document.body.append(host);const root=createRoot(host);
  try{
    await act(async()=>root.render(createElement(VisualizerCanvas,{config:{...VISUALIZER_DEFAULT,enabled:true}})));
    await act(async()=>pending.shift()!(0));
    expect(host.querySelector('canvas')?.dataset.effectiveFps).toBe('30');
    expect(context).toHaveBeenCalledTimes(1);
    // A slider tick (fps 30 -> 60) must apply on the next frame without
    // re-running the effect: getContext is only called once per effect run.
    await act(async()=>root.render(createElement(VisualizerCanvas,{config:{...VISUALIZER_DEFAULT,enabled:true,fps:60}})));
    await act(async()=>pending.shift()!(100));
    expect(host.querySelector('canvas')?.dataset.effectiveFps).toBe('60');
    expect(context).toHaveBeenCalledTimes(1);
  }finally{
    await act(async()=>root.unmount());host.remove();context.mockRestore();vi.unstubAllGlobals();read.mockReset();
    useVisualizerUi.setState({consented:previousConsent});useMusicPlayerStore.setState({isPlaying:previousPlaying});useAppSettingsStore.setState({values:original});
  }
});
