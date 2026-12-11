declare module 'chartsheet' {
  export type ChartSpec = {
    type: 'line' | 'bar' | 'column' | 'area' | 'scatter' | 'pie' | 'doughnut' | 'radar'
    title?: string
    categories?: string
    series: Array<{ nameRef?: string; name?: string; ref: string; color?: string; colour?: string }>
    sheet?: string
    anchor?: { col?: number; row?: number; colOffset?: number; rowOffset?: number }
    width?: number
    height?: number
    xTitle?: string
    yTitle?: string
    legend?: 'r' | 'l' | 't' | 'b' | false
    numberFormat?: string
    gridlines?: boolean
  }
  export function addCharts(workbook: Uint8Array | ArrayBuffer, specs: ChartSpec[]): Promise<Uint8Array>
}
