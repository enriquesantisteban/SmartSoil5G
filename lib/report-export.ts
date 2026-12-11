import ExcelJS from 'exceljs'
import { addCharts, type ChartSpec } from 'chartsheet'

export type ReportHistoryRow = {
  timestamp: string | null
  farm: string
  parcel: string
  crop: string
  moisture: number | null
  moistureChange: number | null
  temperature: number | null
  tension: number | null
  apparentConductivity: number | null
  poreConductivity: number | null
  state: string
}

export type ReportParcelRow = {
  farm: string
  parcel: string
  crop: string
  moisture: number | null
  temperature: number | null
  tension: number | null
  conductivity: number | null
  updatedAt: string | null
  state: string
  recommendation: string
}

export type ReportMetricSummary = { average: number; min: number; max: number; count: number } | null

export async function createAgronomicWorkbook(input: {
  farm: string
  parcel: string
  crop: string
  generatedAt: Date
  recommendation: string
  metrics: Record<string, ReportMetricSummary>
  history: ReportHistoryRow[]
  parcels: ReportParcelRow[]
  includeParcelSheet: boolean
}): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'SmartSoil 5G'
  workbook.subject = 'Informe agronómico de agricultura de precisión'
  workbook.title = `Informe SmartSoil · ${input.farm} · ${input.parcel}`
  workbook.created = input.generatedAt

  const navy = '183028'
  const green = '2F7653'
  const paleGreen = 'EAF3EC'
  const border = 'D8E3DB'
  const muted = '607166'
  const white = 'FFFFFF'
  const titleStyle = { font: { name: 'Aptos', size: 18, bold: true, color: { argb: `FF${white}` } }, fill: { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: `FF${navy}` } }, alignment: { vertical: 'middle' as const } }
  const headerStyle = { font: { name: 'Aptos', size: 10, bold: true, color: { argb: `FF${white}` } }, fill: { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: `FF${green}` } }, alignment: { vertical: 'middle' as const, horizontal: 'center' as const, wrapText: true }, border: { bottom: { style: 'thin' as const, color: { argb: `FF${border}` } } } }
  const outline = { top: { style: 'thin' as const, color: { argb: `FF${border}` } }, bottom: { style: 'thin' as const, color: { argb: `FF${border}` } }, left: { style: 'thin' as const, color: { argb: `FF${border}` } }, right: { style: 'thin' as const, color: { argb: `FF${border}` } } }
  const styleRows = (sheet: ExcelJS.Worksheet, start: number, end: number, columns: number) => {
    for (let rowNumber = start; rowNumber <= end; rowNumber += 1) {
      const row = sheet.getRow(rowNumber)
      for (let column = 1; column <= columns; column += 1) {
        const cell = row.getCell(column)
        cell.border = outline
        cell.alignment = { vertical: 'middle', horizontal: typeof cell.value === 'number' || cell.value instanceof Date ? 'right' : 'left', wrapText: true }
        cell.font = { name: 'Aptos', size: 10, ...cell.font }
        if (rowNumber > start && rowNumber % 2 === 0) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF7FAF7' } }
      }
      const lineCount = Array.from({ length: columns }, (_, index) => {
        const cell = row.getCell(index + 1)
        const value = cell.value instanceof Date ? '00/00/0000 00:00' : typeof cell.value === 'object' && cell.value !== null ? '' : String(cell.value ?? '')
        const width = Math.max(8, sheet.getColumn(index + 1).width ?? 12)
        return value.split('\n').reduce((total, part) => total + Math.max(1, Math.ceil(part.length / Math.max(6, width - 2))), 0)
      }).reduce((maxLines, lines) => Math.max(maxLines, lines), 1)
      row.height = Math.min(120, Math.max(rowNumber === start ? 30 : 22, lineCount * 14 + 8))
    }
  }

  const summary = workbook.addWorksheet('Resumen y Gráficas')
  summary.columns = [
    { key: 'label', width: 10 }, { key: 'value', width: 10 }, { key: 'unit', width: 10 }, { key: 'detail', width: 10 },
    ...Array.from({ length: 24 }, (_, index) => ({ key: `summary-spacer-${index}`, width: 10 })),
  ]
  summary.mergeCells('A1:L1')
  summary.getCell('A1').value = 'SMARTSOIL 5G  |  INFORME AGRONÓMICO'
  summary.getCell('A1').style = titleStyle
  summary.getRow(1).height = 38
  const metadata = [
    ['Finca', input.farm, 'Parcela', input.parcel, 'Cultivo', input.crop, 'Generado', input.generatedAt],
  ]
  metadata.forEach((values, index) => {
    const row = summary.getRow(index + 3)
    values.forEach((value, cellIndex) => { row.getCell(cellIndex + 1).value = value })
    row.height = 24
    for (let column = 1; column <= 8; column += 1) {
      const cell = row.getCell(column)
      cell.border = outline
      cell.alignment = { vertical: 'middle', wrapText: true }
      if ([1, 3, 5, 7].includes(column)) {
        cell.font = { bold: true, color: { argb: `FF${muted}` } }
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${paleGreen}` } }
      }
    }
  })
  summary.getCell('H3').numFmt = 'dd/mm/yyyy hh:mm'

  const metricRows: Array<[string, ReportMetricSummary, string]> = [
    ['Humedad volumétrica', input.metrics.moisture, '% VWC'],
    ['Temperatura del suelo', input.metrics.temperature, '°C'],
    ['Tensión hídrica', input.metrics.tension, 'kPa'],
    ['Conductividad aparente', input.metrics.apparentConductivity, 'dS/m'],
    ['Conductividad de poro', input.metrics.poreConductivity, 'dS/m'],
  ]
  summary.addRow([])
  summary.addRow(['Indicador clave', 'Media', 'Unidad', 'Mínimo · Máximo · Lecturas'])
  const metricHeaderRow = summary.lastRow!.number
  summary.getRow(metricHeaderRow).eachCell((cell) => { cell.style = headerStyle })
  metricRows.forEach(([label, metric, unit]) => {
    const row = summary.addRow([label, metric?.average ?? null, unit, metric ? `${metric.min.toFixed(2)} · ${metric.max.toFixed(2)} · ${metric.count} lecturas` : 'Sin lecturas disponibles'])
    row.getCell(2).numFmt = '#,##0.00'
  })
  const recommendationRow = summary.addRow(['Recomendación agronómica', input.recommendation])
  summary.mergeCells(`B${recommendationRow.number}:L${recommendationRow.number}`)
  recommendationRow.height = 22
  recommendationRow.getCell(1).font = { bold: true, color: { argb: `FF${green}` } }
  recommendationRow.getCell(1).alignment = { horizontal: 'left', wrapText: true }
  summary.getCell(`B${recommendationRow.number}`).alignment = { horizontal: 'left', wrapText: true }
  summary.getCell(`B${recommendationRow.number}`).border = outline
  summary.getCell(`A${recommendationRow.number}`).border = outline

  const historySheet = workbook.addWorksheet('Histórico de Lecturas', { views: [{ state: 'frozen', ySplit: 1 }] })
  const historyHeaders = ['Fecha/Hora', 'Finca', 'Parcela', 'Cultivo', 'Humedad % VWC', 'Variación VWC', 'Temperatura °C', 'Tensión kPa', 'Conductividad aparente dS/m', 'Conductividad de poro dS/m', 'Estado']
  historySheet.addRow(historyHeaders)
  historySheet.columns = [
    { width: 21 }, { width: 25 }, { width: 25 }, { width: 22 }, { width: 17 }, { width: 18 }, { width: 17 }, { width: 15 }, { width: 25 }, { width: 26 }, { width: 23 },
  ]
  input.history.forEach((record) => historySheet.addRow([
    record.timestamp ? new Date(record.timestamp) : null, record.farm, record.parcel, record.crop, record.moisture,
    record.moistureChange, record.temperature, record.tension, record.apparentConductivity, record.poreConductivity, record.state,
  ]))
  const displayText = (cell: ExcelJS.Cell) => {
    const value = cell.value
    if (value instanceof Date) return '00/00/0000 00:00'
    if (typeof value === 'number') {
      const decimals = String(cell.numFmt ?? '').match(/\.([0#]+)/)?.[1].length
      return decimals === undefined ? String(value) : value.toFixed(decimals)
    }
    if (typeof value === 'object' && value !== null) {
      if ('richText' in value && Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('')
      if ('text' in value && typeof value.text === 'string') return value.text
      if ('result' in value) return String(value.result ?? '')
      return ''
    }
    return String(value ?? '')
  }
  const autoFit = (sheet: ExcelJS.Worksheet, min = 12, max = 44) => {
    sheet.columns.forEach((column) => {
      let widest = min
      column.eachCell?.({ includeEmpty: false }, (cell) => {
        if (cell.isMerged) return
        const value = displayText(cell)
        widest = Math.max(widest, value.split('\n').reduce((length, part) => Math.max(length, part.length), 0) + 3)
      })
      column.width = Math.min(max, widest)
    })
    sheet.eachRow((row) => {
      const maxLines = row.cellCount ? Math.max(...Array.from({ length: row.cellCount }, (_, index) => {
        const cell = row.getCell(index + 1)
        const value = displayText(cell)
        const merge = cell.isMerged ? sheet.model.merges?.find((range) => range.split(':')[0] === cell.address) : undefined
        const endColumnLetters = String(merge?.split(':')[1] ?? '').match(/[A-Z]+/)?.[0]
        const endColumn = endColumnLetters ? [...endColumnLetters].reduce((number, letter) => number * 26 + letter.charCodeAt(0) - 64, 0) : index + 1
        const width = Math.max(8, Array.from({ length: endColumn - index }, (_, offset) => sheet.getColumn(index + offset + 1).width ?? 12).reduce((sum, columnWidth) => sum + columnWidth, 0))
        return value.split('\n').reduce((total, part) => total + Math.max(1, Math.ceil(part.length / Math.max(6, width - 2))), 0)
      })) : 1
      row.height = Math.min(120, Math.max(row.height ?? 22, maxLines * 14 + 8))
    })
  }
  historySheet.autoFilter = { from: 'A1', to: `K${Math.max(1, historySheet.rowCount)}` }
  autoFit(historySheet, 14, 42)
  styleRows(historySheet, 1, historySheet.rowCount, historyHeaders.length)
  historySheet.getRow(1).eachCell((cell) => { cell.style = headerStyle })
  for (let row = 2; row <= historySheet.rowCount; row += 1) {
    historySheet.getCell(row, 1).numFmt = 'dd/mm/yyyy hh:mm'
    for (const column of [5, 6, 7, 8, 9, 10]) historySheet.getCell(row, column).numFmt = '#,##0.00;[Red]-#,##0.00;–'
  }

  let parcelSheet: ExcelJS.Worksheet | undefined
  if (input.includeParcelSheet) {
    parcelSheet = workbook.addWorksheet('Parcelas y Riego', { views: [{ state: 'frozen', ySplit: 1 }] })
    const parcelHeaders = ['Finca', 'Parcela', 'Cultivo', 'Humedad actual % VWC', 'Temperatura °C', 'Tensión kPa', 'Conductividad dS/m', 'Última lectura', 'Estado', 'Recomendación de riego']
    parcelSheet.addRow(parcelHeaders)
    parcelSheet.columns = [{ width: 25 }, { width: 26 }, { width: 22 }, { width: 22 }, { width: 17 }, { width: 16 }, { width: 20 }, { width: 21 }, { width: 23 }, { width: 62 }]
    input.parcels.forEach((parcel) => parcelSheet!.addRow([
      parcel.farm, parcel.parcel, parcel.crop, parcel.moisture, parcel.temperature, parcel.tension,
      parcel.conductivity, parcel.updatedAt ? new Date(parcel.updatedAt) : null, parcel.state, parcel.recommendation,
    ]))
    parcelSheet.autoFilter = { from: 'A1', to: `J${Math.max(1, parcelSheet.rowCount)}` }
    autoFit(parcelSheet, 14, 48)
    styleRows(parcelSheet, 1, parcelSheet.rowCount, parcelHeaders.length)
    parcelSheet.getRow(1).eachCell((cell) => { cell.style = headerStyle })
    for (let row = 2; row <= parcelSheet.rowCount; row += 1) {
      parcelSheet.getCell(row, 8).numFmt = 'dd/mm/yyyy hh:mm'
      for (const column of [4, 5, 6, 7]) parcelSheet.getCell(row, column).numFmt = '#,##0.00;[Red]-#,##0.00;–'
    }
  }

  for (let row = metricHeaderRow + 1; row <= metricHeaderRow + metricRows.length; row += 1) {
    summary.getCell(row, 2).numFmt = '#,##0.00'
  }
  summary.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.3, right: 0.3, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } }
  historySheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.25, right: 0.25, top: 0.5, bottom: 0.5, header: 0.2, footer: 0.2 } }
  if (parcelSheet) parcelSheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 }

  const parcelKeys = [...new Set(input.history.map((row) => `${row.farm}\u0000${row.parcel}`))]
  const chartTimes = [...new Set(input.history.flatMap((row) => row.timestamp ? [row.timestamp] : []))].sort((a, b) => new Date(a).getTime() - new Date(b).getTime())
  const chartMatrix = new Map(chartTimes.map((timestamp) => [timestamp, new Map<string, number>()]))
  for (const row of input.history) {
    if (!row.timestamp) continue
    const values = chartMatrix.get(row.timestamp)!
    const parcelIndex = parcelKeys.indexOf(`${row.farm}\u0000${row.parcel}`)
    if (row.moisture !== null) values.set(`moisture_${parcelIndex}`, row.moisture)
    if (row.tension !== null) values.set(`tension_${parcelIndex}`, row.tension)
    if (row.temperature !== null) values.set(`temperature_${parcelIndex}`, row.temperature)
  }
  const helperHeaderRow = recommendationRow.number + 21
  const helperDataStart = helperHeaderRow + 2
  const timeColumn = 1
  const metricColumnStart = 2
  const chartMetrics = [
    { key: 'moisture', title: 'Humedad volumétrica (% VWC)', yTitle: '% VWC', color: '#31835C' },
    { key: 'tension', title: 'Tensión hídrica (kPa)', yTitle: 'kPa', color: '#4C87B7' },
    { key: 'temperature', title: 'Temperatura del suelo (°C)', yTitle: '°C', color: '#D48843' },
  ] as const
  if (parcelKeys.length) summary.mergeCells(helperHeaderRow, 1, helperHeaderRow, metricColumnStart + chartMetrics.length * parcelKeys.length - 1)
  summary.getCell(helperHeaderRow, 1).value = 'Datos de apoyo de las gráficas · series por parcela'
  summary.getCell(helperHeaderRow, 1).font = { bold: true, color: { argb: `FF${green}` } }
  summary.getColumn(timeColumn).width = 10
  summary.getCell(helperHeaderRow + 1, timeColumn).value = 'Fecha/Hora'
  const chartColumn = (metricIndex: number, parcelIndex: number) => metricColumnStart + metricIndex * parcelKeys.length + parcelIndex
  chartMetrics.forEach((metric, metricIndex) => parcelKeys.forEach((parcelKey, parcelIndex) => {
    const parcel = input.parcels.find((item) => `${item.farm}\u0000${item.parcel}` === parcelKey)
    const column = chartColumn(metricIndex, parcelIndex)
    summary.getCell(helperHeaderRow + 1, column).value = `${metric.key === 'moisture' ? 'Humedad' : metric.key === 'tension' ? 'Tensión' : 'Temperatura'} · ${parcel?.parcel ?? parcelKey.split('\u0000')[1]}`
    summary.getCell(helperHeaderRow + 1, column).style = headerStyle
    summary.getColumn(column).width = 10
  }))
  summary.getCell(helperHeaderRow + 1, timeColumn).style = headerStyle
  chartTimes.forEach((timestamp, timeIndex) => {
    const rowNumber = helperDataStart + timeIndex
    const date = new Date(timestamp)
    const dateLabel = `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')} ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
    summary.getCell(rowNumber, timeColumn).value = dateLabel
    const values = chartMatrix.get(timestamp)!
    chartMetrics.forEach((metric, metricIndex) => parcelKeys.forEach((_, parcelIndex) => {
      const value = values.get(`${metric.key}_${parcelIndex}`)
      if (value !== undefined) summary.getCell(rowNumber, chartColumn(metricIndex, parcelIndex)).value = value
    }))
  })
  const helperDataEnd = Math.max(helperDataStart, helperDataStart + chartTimes.length - 1)
  const helperLastColumn = metricColumnStart + chartMetrics.length * parcelKeys.length - 1
  if (helperLastColumn >= timeColumn) {
    autoFit(summary, 10, 60)
    styleRows(summary, helperHeaderRow + 1, helperDataEnd, helperLastColumn)
    summary.getRow(helperHeaderRow + 1).eachCell((cell) => { cell.style = headerStyle })
  }
  autoFit(summary, 10, 60)
  summary.eachRow((row) => row.eachCell((cell) => {
    cell.font = { ...cell.font, name: 'Aptos', size: cell.font?.size ?? 10 }
    cell.alignment = { vertical: 'middle', horizontal: typeof cell.value === 'number' || cell.value instanceof Date ? 'right' : 'left', wrapText: true }
    if (cell.value !== null && cell.value !== undefined) cell.border = outline
  }))
  recommendationRow.getCell(1).alignment = { horizontal: 'left', wrapText: true }
  summary.getCell(`B${recommendationRow.number}`).alignment = { horizontal: 'left', wrapText: true }
  const columnName = (columnNumber: number) => {
    let number = columnNumber
    let name = ''
    while (number > 0) {
      const remainder = (number - 1) % 26
      name = String.fromCharCode(65 + remainder) + name
      number = Math.floor((number - 1) / 26)
    }
    return name
  }
  const chartColors = ['#31835C', '#4C87B7', '#D48843', '#9B7ACB', '#D36E68', '#3D9D94', '#B4A044', '#697BC8', '#A66B42']
  const chartSeries: ChartSpec['series'] = chartMetrics.flatMap((metric, metricIndex) => parcelKeys.flatMap((parcelKey, parcelIndex) => {
    const values = chartTimes.map((timestamp) => chartMatrix.get(timestamp)?.get(`${metric.key}_${parcelIndex}`)).filter((value) => value !== undefined)
    if (!values.length) return []
    const column = columnName(chartColumn(metricIndex, parcelIndex))
    const parcel = input.parcels.find((item) => `${item.farm}\u0000${item.parcel}` === parcelKey)
    return [{ name: `${metric.title} · ${parcel?.farm ?? ''} ${parcel?.parcel ?? parcelKey.split('\u0000')[1]}`, ref: `'Resumen y Gráficas'!$${column}$${helperDataStart}:$${column}$${helperDataEnd}`, color: parcelKeys.length === 1 ? metric.color : chartColors[(metricIndex * parcelKeys.length + parcelIndex) % chartColors.length] }]
  }))
  const charts: ChartSpec[] = chartTimes.length && chartSeries.length ? [{
    type: 'line',
    title: 'Evolución de variables del suelo',
    xTitle: 'Fecha y hora',
    yTitle: 'Valor numérico (unidades indicadas en la leyenda)',
    categories: `'Resumen y Gráficas'!$A$${helperDataStart}:$A$${helperDataEnd}`,
    series: chartSeries,
    sheet: 'Resumen y Gráficas',
    anchor: { col: 0, row: helperDataEnd + 3 },
    width: 950,
    height: 360,
    legend: 'b',
    numberFormat: '0.0',
  }] : []

  const workbookBytes = await workbook.xlsx.writeBuffer()
  return charts.length ? addCharts(workbookBytes, charts) : new Uint8Array(workbookBytes)
}
