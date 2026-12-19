import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Fragment } from '@gum-jsx/core'
import type { GpuRenderer } from '@gum-jsx/gpu'
import { GumFragment } from '@gum-jsx/react'
import wasmAsset from 'canvaskit-wasm/bin/canvaskit.wasm?url'

// CanvasKit aborts outside its promise on a failed download. Fetch once
// before starting either layer so a missing asset leaves the SVG usable.
let wasm: Promise<string> | undefined
function wasmURL() {
  return (wasm ??= fetch(wasmAsset)
    .then(async response => {
      const blob = await response.blob()
      if (!response.ok || blob.type !== 'application/wasm') throw Error('CanvasKit unavailable')
      return URL.createObjectURL(blob)
    })
    .catch(error => {
      wasm = undefined
      throw error
    }))
}

// Show the current scene immediately. GPU and SVG share the same geometry.
export const Layer = memo(function Layer({ fragment, ratio }: { fragment: Fragment; ratio: number }) {
  const host = useRef<HTMLDivElement>(null)
  const [renderer, setRenderer] = useState<GpuRenderer>()
  const [attempt, retry] = useState(0)
  const [ready, setReady] = useState(false)
  const failed = useRef<() => void>(() => {})
  useEffect(() => {
    const canvas = document.createElement('canvas')
    host.current!.appendChild(canvas)
    let cancelled = false,
      gpu: GpuRenderer | undefined
    let timer: number | undefined
    const clear = () => {
      cancelled = true
      canvas.removeEventListener('webglcontextlost', lose)
      gpu?.dispose()
      canvas.remove()
    }
    function lose() {
      if (cancelled) return
      clear()
      setReady(false)
      setRenderer(undefined)
      if (!attempt) timer = window.setTimeout(() => retry(1), 1500)
    }
    failed.current = lose
    canvas.addEventListener('webglcontextlost', lose)
    Promise.all([import('@gum-jsx/gpu'), wasmURL()])
      .then(([{ create_gpu_renderer }, wasm_url]) => create_gpu_renderer(canvas, { wasm_url }))
      .then(r => {
        if (cancelled) return r.dispose()
        gpu = r
        canvas.dataset.driver = r.info.renderer
        setRenderer(r)
      })
      .catch(lose)
    return () => {
      clearTimeout(timer)
      clear()
    }
  }, [attempt])
  useLayoutEffect(() => {
    if (!renderer) return
    try {
      renderer.resize(fragment.size, ratio)
      renderer.render(fragment)
      if (renderer.info.skipped_text_runs) return failed.current()
      setReady(true)
    } catch {
      failed.current()
    }
  }, [fragment, renderer, ratio])
  return (
    <div className="layer" aria-hidden="true">
      {!ready && <GumFragment fragment={fragment} precision={4} />}
      <div ref={host} hidden={!ready} />
    </div>
  )
})
