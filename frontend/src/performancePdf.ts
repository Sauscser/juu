import { jsPDF } from 'jspdf'
import { chartPeriodKeys, groupAlignedChartPeriods, groupChartPeriods, type ChartRange } from './chartPresentation'
import { compareValues, periodOffset } from './performanceComparison'
import type { PerformanceReport, TeamBreakdownData } from './PerformanceCharts'

type PdfReport = {
  metric: string
  scope: string
  products: string[]
  productsById: Record<string, string>
  geography: string
  report: PerformanceReport
  visualization: 'auto' | 'cards' | 'line' | 'bars' | 'distribution'
  gaussianOverlay: boolean
  comparison?: { label: string; report: PerformanceReport }
  target?: { label: string; value?: number; unavailableReason?: string }
  teams?: TeamBreakdownData
  mapImage?: string
}

type CombinedPdfReport = {
  scope: string
  geography: string
  from: string
  to: string
  bucket: ChartRange['bucket']
  operator: string
  showChart: boolean
  chartUnavailableReason?: string
  result: number | null
  resultUnit: string
  left: { value: number; unit: string; items: string[] }
  right: { value: number; unit: string; items: string[] }
  target?: { value: number; variance?: number }
  periods: Array<{ period: string; left: number; right: number; value: number | null }>
}

const pageWidth = 210
const pageHeight = 297
const margin = 15
const contentWidth = pageWidth - margin * 2
const ink: [number, number, number] = [35, 51, 44]
const muted: [number, number, number] = [110, 125, 116]
const green: [number, number, number] = [47, 128, 107]
const pale: [number, number, number] = [239, 246, 239]
const rule: [number, number, number] = [225, 233, 225]

class ReportDocument {
  readonly doc = new jsPDF({ format: 'a4', unit: 'mm', compress: true })
  private y = 0
  private pageNumber = 1

  constructor(private title: string, private subtitle: string) {
    this.drawHeader(true)
    this.y = 42
  }

  finish(): Blob {
    this.drawFooter()
    return this.doc.output('blob')
  }

  heading(title: string, subtitle?: string): void {
    this.ensure(13)
    this.doc.setFont('helvetica', 'bold')
    this.doc.setFontSize(12)
    this.doc.setTextColor(...ink)
    this.doc.text(title, margin, this.y)
    this.y += 5
    if (subtitle) {
      this.paragraph(subtitle, 8, muted)
      this.y += 1
    }
    this.doc.setDrawColor(...rule)
    this.doc.line(margin, this.y, pageWidth - margin, this.y)
    this.y += 5
  }

  paragraph(value: string, size = 9, color: [number, number, number] = ink): void {
    const lines = this.doc.splitTextToSize(printable(value), contentWidth) as string[]
    this.doc.setFont('helvetica', 'normal')
    this.doc.setFontSize(size)
    this.doc.setTextColor(...color)
    for (const line of lines) {
      this.ensure(5)
      this.doc.text(line, margin, this.y)
      this.y += 4.5
    }
  }

  cards(items: Array<{ label: string; value: string; detail?: string }>): void {
    const gap = 3
    const width = (contentWidth - gap * (items.length - 1)) / items.length
    const height = 25
    this.ensure(height + 3)
    items.forEach((item, index) => {
      const x = margin + index * (width + gap)
      this.doc.setFillColor(...pale)
      this.doc.setDrawColor(...rule)
      this.doc.roundedRect(x, this.y, width, height, 2, 2, 'FD')
      this.doc.setFont('helvetica', 'bold')
      this.doc.setFontSize(7)
      this.doc.setTextColor(...muted)
      this.doc.text(item.label.toUpperCase(), x + 3, this.y + 5)
      this.doc.setFontSize(12)
      this.doc.setTextColor(...ink)
      this.doc.text(this.fit(item.value, width - 6, 12), x + 3, this.y + 12)
      if (item.detail) {
        this.doc.setFont('helvetica', 'normal')
        this.doc.setFontSize(6.5)
        this.doc.setTextColor(...muted)
        const detail = this.doc.splitTextToSize(item.detail, width - 6) as string[]
        this.doc.text(detail.slice(0, 2), x + 3, this.y + 17)
      }
    })
    this.y += height + 5
  }

  table(headers: string[], rows: string[][], widths?: number[]): void {
    const columns = widths ?? headers.map(() => contentWidth / headers.length)
    const drawHeader = () => {
      this.ensure(10)
      this.doc.setFillColor(...pale)
      this.doc.rect(margin, this.y - 4, contentWidth, 8, 'F')
      this.doc.setFont('helvetica', 'bold')
      this.doc.setFontSize(7)
      this.doc.setTextColor(...ink)
      let x = margin + 2
      headers.forEach((header, index) => {
        this.doc.text(this.fit(header, columns[index] - 4, 7), x, this.y + 1)
        x += columns[index]
      })
      this.y += 7
    }
    drawHeader()
    for (const row of rows) {
      const lineGroups = row.map((cell, index) => {
        this.doc.setFont('helvetica', 'normal')
        this.doc.setFontSize(7)
        return this.doc.splitTextToSize(printable(cell), columns[index] - 4) as string[]
      })
      const rowHeight = Math.max(6, ...lineGroups.map((lines) => lines.length * 3.4)) + 2
      if (this.y + rowHeight > pageHeight - 14) {
        this.newPage()
        drawHeader()
      }
      this.doc.setFont('helvetica', 'normal')
      this.doc.setFontSize(7)
      this.doc.setTextColor(...ink)
      let x = margin + 2
      lineGroups.forEach((lines, index) => {
        this.doc.text(lines, x, this.y)
        x += columns[index]
      })
      this.y += rowHeight
      this.doc.setDrawColor(...rule)
      this.doc.line(margin, this.y - 1, pageWidth - margin, this.y - 1)
    }
    this.y += 4
  }

  lineChart(
    title: string,
    periods: string[],
    series: Array<{ label: string; values: Array<number | undefined>; color: [number, number, number] }>,
    unit: string,
  ): void {
    const values = series.flatMap((item) => item.values.filter((value): value is number => value !== undefined))
    if (!periods.length || !values.length) return
    this.heading(title, `Reporting period · ${unit}`)
    const chartHeight = 61
    this.ensure(chartHeight + 4)
    const left = margin + 12
    const right = pageWidth - margin - 2
    const top = this.y + 4
    const bottom = this.y + 45
    const minValue = Math.min(...values)
    const maxValue = Math.max(...values)
    const span = maxValue - minValue || Math.abs(maxValue) || 1
    const yFor = (value: number) => bottom - ((value - (minValue - span * 0.08)) / (span * 1.16)) * (bottom - top)
    this.doc.setDrawColor(...rule)
    for (let tick = 0; tick <= 4; tick += 1) {
      const value = minValue + span * tick / 4
      const y = yFor(value)
      this.doc.line(left, y, right, y)
      this.doc.setFont('helvetica', 'normal')
      this.doc.setFontSize(6)
      this.doc.setTextColor(...muted)
      this.doc.text(formatNumber(value), left - 2, y + 1, { align: 'right' })
    }
    series.forEach((item) => {
      this.doc.setDrawColor(...item.color)
      this.doc.setLineWidth(0.65)
      let previous: { x: number; y: number } | undefined
      item.values.forEach((value, index) => {
        if (value === undefined) {
          previous = undefined
          return
        }
        const x = periods.length === 1 ? left : left + index / (periods.length - 1) * (right - left)
        const point = { x, y: yFor(value) }
        if (previous) this.doc.line(previous.x, previous.y, point.x, point.y)
        this.doc.setFillColor(...item.color)
        this.doc.circle(point.x, point.y, 0.65, 'F')
        previous = point
      })
    })
    const labelIndexes = new Set([0, Math.floor((periods.length - 1) / 2), periods.length - 1])
    this.doc.setFont('helvetica', 'normal')
    this.doc.setFontSize(6)
    this.doc.setTextColor(...muted)
    for (const index of labelIndexes) {
      const x = periods.length === 1 ? left : left + index / (periods.length - 1) * (right - left)
      this.doc.text(periods[index], x, bottom + 5, { align: index === 0 ? 'left' : index === periods.length - 1 ? 'right' : 'center' })
    }
    let legendX = left
    for (const item of series) {
      this.doc.setFillColor(...item.color)
      this.doc.circle(legendX, this.y + 56, 1, 'F')
      this.doc.setFontSize(7)
      this.doc.setTextColor(...ink)
      this.doc.text(item.label, legendX + 3, this.y + 57)
      legendX += 25 + this.doc.getTextWidth(item.label)
    }
    this.y += chartHeight
  }

  donutChart(rows: Array<{ label: string; value: number }>, unit: string): void {
    const total = rows.reduce((sum, row) => sum + row.value, 0)
    if (!rows.length || total <= 0) return
    this.heading('Product mix', 'Share of positive product values')
    this.ensure(55)
    const centerX = margin + 34
    const centerY = this.y + 24
    const radius = 19
    const colors: Array<[number, number, number]> = [
      [84, 123, 97], [193, 129, 92], [100, 127, 154], [154, 122, 171],
      [196, 162, 78], [77, 153, 147], [177, 110, 120], [113, 139, 67],
      [120, 131, 169], [183, 138, 87],
    ]
    let angle = -Math.PI / 2
    rows.forEach((row, index) => {
      const endAngle = angle + row.value / total * Math.PI * 2
      this.doc.setFillColor(...colors[index % colors.length])
      for (let step = angle; step < endAngle; step += Math.PI / 30) {
        const next = Math.min(endAngle, step + Math.PI / 30)
        this.doc.triangle(
          centerX, centerY,
          centerX + Math.cos(step) * radius, centerY + Math.sin(step) * radius,
          centerX + Math.cos(next) * radius, centerY + Math.sin(next) * radius,
          'F',
        )
      }
      angle = endAngle
    })
    this.doc.setFillColor(255, 255, 255)
    this.doc.circle(centerX, centerY, 10, 'F')
    this.doc.setFont('helvetica', 'bold')
    this.doc.setFontSize(7)
    this.doc.setTextColor(...ink)
    this.doc.text(formatNumber(total), centerX, centerY + 1, { align: 'center' })
    this.doc.setFont('helvetica', 'normal')
    this.doc.setFontSize(6)
    this.doc.setTextColor(...muted)
    this.doc.text(unit, centerX, centerY + 5, { align: 'center' })
    const legendX = margin + 70
    rows.slice(0, 10).forEach((row, index) => {
      const rowY = this.y + 4 + index * 6
      this.doc.setFillColor(...colors[index % colors.length])
      this.doc.circle(legendX, rowY - 0.6, 1, 'F')
      this.doc.setFont('helvetica', 'normal')
      this.doc.setFontSize(7)
      this.doc.setTextColor(...ink)
      this.doc.text(this.fit(row.label, 75, 7), legendX + 3, rowY)
      this.doc.text(`${formatNumber(row.value / total * 100)}%`, pageWidth - margin, rowY, { align: 'right' })
    })
    this.y += Math.max(50, Math.min(rows.length, 10) * 6 + 5)
  }

  barChart(
    title: string,
    rows: Array<{ label: string; value: number; comparison?: boolean }>,
    unit: string,
  ): void {
    if (!rows.length) return
    this.heading(title, unit)
    const maximum = Math.max(1, ...rows.map((row) => Math.abs(row.value)))
    const labelWidth = 66
    const valueWidth = 30
    const barWidth = contentWidth - labelWidth - valueWidth - 4
    for (const row of rows) {
      this.ensure(9)
      const startY = this.y
      this.doc.setFont('helvetica', 'normal')
      this.doc.setFontSize(6.5)
      this.doc.setTextColor(...ink)
      this.doc.text(this.fit(row.label, labelWidth - 3, 6.5), margin, startY + 3)
      const trackX = margin + labelWidth
      this.doc.setFillColor(239, 243, 239)
      this.doc.roundedRect(trackX, startY, barWidth, 4, 1, 1, 'F')
      const barColor: [number, number, number] = row.comparison
        ? row.value < 0 ? [197, 139, 123] : [135, 158, 179]
        : row.value < 0 ? [179, 102, 80] : green
      this.doc.setFillColor(...barColor)
      this.doc.roundedRect(trackX, startY, Math.max(0.5, Math.abs(row.value) / maximum * barWidth), 4, 1, 1, 'F')
      this.doc.setTextColor(...ink)
      this.doc.text(formatNumber(row.value), pageWidth - margin, startY + 3, { align: 'right' })
      this.y += 7
    }
    this.y += 3
  }

  distributionChart(report: PerformanceReport, gaussianOverlay: boolean): void {
    const distribution = report.distribution
    if (!distribution) {
      this.heading('Observation distribution')
      this.paragraph(report.distributionUnavailableReason ?? 'No valid event observations are available for this selection.', 8, muted)
      return
    }
    this.heading('Observation distribution', `Valid event-level observations · ${report.metric.unit}`)
    const chartHeight = 61
    this.ensure(chartHeight + 4)
    const left = margin + 12
    const right = pageWidth - margin - 2
    const top = this.y + 3
    const bottom = this.y + 43
    const minimum = distribution.minimum
    const maximum = distribution.maximum
    const valueRange = maximum - minimum || 1
    const binWidth = distribution.bins.length ? valueRange / distribution.bins.length : 1
    const canShowGaussian = gaussianOverlay &&
      distribution.observationCount >= 30 &&
      distribution.standardDeviation !== null && distribution.standardDeviation > 0 &&
      minimum < maximum
    const gaussian = canShowGaussian
      ? Array.from({ length: 61 }, (_, index) => {
        const value = minimum + valueRange * index / 60
        const z = (value - distribution.mean) / distribution.standardDeviation!
        return {
          value,
          count: distribution.observationCount * binWidth *
            Math.exp(-0.5 * z * z) / (distribution.standardDeviation! * Math.sqrt(2 * Math.PI)),
        }
      })
      : []
    const maxCount = Math.max(1, ...distribution.bins.map((bin) => bin.count), ...gaussian.map((point) => point.count))
    const xFor = (value: number) => left + (value - minimum) / valueRange * (right - left)
    const yFor = (count: number) => bottom - count / maxCount * (bottom - top)
    this.doc.setDrawColor(...rule)
    for (let tick = 0; tick <= 4; tick += 1) {
      const y = bottom - (bottom - top) * tick / 4
      this.doc.line(left, y, right, y)
    }
    this.doc.setFillColor(...green)
    for (const bin of distribution.bins) {
      const x = xFor(bin.from)
      const end = xFor(bin.to)
      const width = distribution.bins.length === 1 ? right - left : Math.max(0.5, end - x - 0.6)
      this.doc.rect(x, yFor(bin.count), width, Math.max(0.2, bottom - yFor(bin.count)), 'F')
    }
    if (gaussian.length) {
      this.doc.setDrawColor(100, 127, 154)
      this.doc.setLineWidth(0.8)
      for (let index = 1; index < gaussian.length; index += 1) {
        this.doc.line(
          xFor(gaussian[index - 1].value), yFor(gaussian[index - 1].count),
          xFor(gaussian[index].value), yFor(gaussian[index].count),
        )
      }
    }
    this.doc.setFont('helvetica', 'normal')
    this.doc.setFontSize(6)
    this.doc.setTextColor(...muted)
    for (let tick = 0; tick <= 4; tick += 1) {
      const value = minimum + valueRange * tick / 4
      this.doc.text(formatNumber(value), xFor(value), bottom + 5, {
        align: tick === 0 ? 'left' : tick === 4 ? 'right' : 'center',
      })
    }
    this.doc.setTextColor(...ink)
    this.doc.text(`Observations · ${distribution.observationCount}`, left, this.y + 55)
    if (gaussian.length) {
      this.doc.setTextColor(100, 127, 154)
      this.doc.text('Gaussian reference · normality not tested', left + 38, this.y + 55)
    }
    this.y += chartHeight
  }

  imagePage(image: string, title: string, subtitle: string): void {
    this.newPage()
    this.heading(title, subtitle)
    const maxHeight = pageHeight - this.y - 20
    const maxWidth = contentWidth
    const imageProps = this.doc.getImageProperties(image)
    const ratio = imageProps.width / imageProps.height
    const width = Math.min(maxWidth, maxHeight * ratio)
    const height = width / ratio
    this.doc.addImage(image, 'PNG', margin + (maxWidth - width) / 2, this.y, width, height)
    this.y += height + 5
  }

  private fit(value: string, width: number, size: number): string {
    this.doc.setFontSize(size)
    const clean = printable(value)
    if (this.doc.getTextWidth(clean) <= width) return clean
    let result = clean
    while (result.length > 1 && this.doc.getTextWidth(`${result}...`) > width) result = result.slice(0, -1)
    return `${result}...`
  }

  private ensure(height: number): void {
    if (this.y + height > pageHeight - 14) this.newPage()
  }

  private newPage(): void {
    this.drawFooter()
    this.doc.addPage()
    this.pageNumber += 1
    this.drawHeader(false)
    this.y = 34
  }

  private drawHeader(cover: boolean): void {
    this.doc.setFillColor(...green)
    this.doc.rect(0, 0, pageWidth, cover ? 30 : 22, 'F')
    this.doc.setTextColor(255, 255, 255)
    this.doc.setFont('helvetica', 'bold')
    this.doc.setFontSize(cover ? 10 : 8)
    this.doc.text('JUU  /  PERFORMANCE', margin, cover ? 10 : 9)
    this.doc.setFont('helvetica', 'normal')
    this.doc.setFontSize(cover ? 17 : 11)
    this.doc.text(printable(cover ? this.title : 'PERFORMANCE REPORT'), margin, cover ? 20 : 16)
    this.doc.setFontSize(7)
    this.doc.text(printable(cover ? this.subtitle : this.title), pageWidth - margin, cover ? 11 : 9, { align: 'right' })
    if (cover) {
      this.doc.setFontSize(7)
      this.doc.text(`Generated ${new Date().toLocaleString()}`, pageWidth - margin, 20, { align: 'right' })
    }
  }

  private drawFooter(): void {
    this.doc.setDrawColor(...rule)
    this.doc.line(margin, pageHeight - 10, pageWidth - margin, pageHeight - 10)
    this.doc.setFont('helvetica', 'normal')
    this.doc.setFontSize(7)
    this.doc.setTextColor(...muted)
    this.doc.text('Juu business performance report', margin, pageHeight - 6)
    this.doc.text(`Page ${this.pageNumber}`, pageWidth - margin, pageHeight - 6, { align: 'right' })
  }
}

export function createPerformancePdf(input: PdfReport): Blob {
  const { report } = input
  const document = new ReportDocument('PERFORMANCE REPORT', `${input.metric} · ${input.scope}`)
  const range = report.range
  const viewLabel = input.visualization === 'auto' ? 'Automatic dashboard'
    : input.visualization === 'cards' ? 'Summary cards'
      : input.visualization === 'line' ? 'Line chart'
        : input.visualization === 'bars' ? 'Period bars'
          : 'Observation distribution'
  document.paragraph(
    `${input.metric} for ${input.products.join(', ') || 'selected products'} · ${input.scope} · ${input.geography} · ` +
    `${range ? `${range.from} to ${range.to} (${range.bucket} reporting)` : 'reporting period unavailable'} · View: ${viewLabel}`,
    8,
    muted,
  )

  const actual = report.summary.value
  const periodCount = range ? countPeriods(range.from, range.to, range.bucket) : 1
  const targetValue = input.target?.value === undefined
    ? undefined
    : report.metric.aggregation === 'sum' || report.metric.aggregation === 'count'
      ? input.target.value * periodCount
      : input.target.value
  const perPeriodTarget = input.target?.value
  const variance = actual !== null && targetValue !== undefined ? actual - targetValue : undefined
  document.cards([
    { label: 'Actual', value: `${formatNumber(actual)} ${report.metric.unit}`, detail: `${formatNumber(report.summary.calculatedEvents)} calculated periods/events` },
    { label: input.target?.label ?? 'Target', value: targetValue === undefined ? 'Not available' : `${formatNumber(targetValue)} ${report.metric.unit}`, detail: input.target?.unavailableReason ?? (targetValue === undefined ? 'No matching target' : 'Configured target') },
    { label: 'Variance', value: variance === undefined ? 'Not available' : `${variance > 0 ? '+' : ''}${formatNumber(variance)} ${report.metric.unit}`, detail: variance !== undefined && actual !== null && targetValue ? `${formatNumber(actual / targetValue * 100)}% of target` : 'Target comparison unavailable' },
  ])
  document.cards([
    { label: 'Matched events', value: formatNumber(report.summary.matchedEvents) },
    { label: 'Excluded events', value: formatNumber(report.summary.excludedEvents), detail: report.calculation?.kind === 'percentage-of-reference' ? `${report.calculation.zeroReferencePeriods ?? 0} zero-reference · ${report.calculation.missingReferencePeriods ?? 0} missing-reference periods` : undefined },
    { label: 'Direction', value: report.metric.direction === 'higher' ? 'Higher is better' : report.metric.direction === 'lower' ? 'Lower is better' : 'Not specified', detail: report.metric.aggregation ? `Aggregation: ${report.metric.aggregation}` : undefined },
  ])

  if (input.comparison) {
    const comparisonReport = input.comparison.report
    const changes = compareValues(actual, comparisonReport.summary.value)
    document.heading('Comparison', input.comparison.label)
    document.table(['Measure', 'Current', 'Comparison', 'Change'], [
      ['Value', `${formatNumber(actual)} ${report.metric.unit}`, `${formatNumber(comparisonReport.summary.value)} ${report.metric.unit}`, changes.difference === undefined ? 'Not available' : `${changes.difference > 0 ? '+' : ''}${formatNumber(changes.difference)} ${report.metric.unit}`],
      ['Percent change', '', '', changes.percentChange === undefined ? 'Not available' : `${changes.percentChange > 0 ? '+' : ''}${formatNumber(changes.percentChange)}%`],
      ['Matched events', formatNumber(report.summary.matchedEvents), formatNumber(comparisonReport.summary.matchedEvents), ''],
      ['Excluded events', formatNumber(report.summary.excludedEvents), formatNumber(comparisonReport.summary.excludedEvents), ''],
    ])
    if (comparisonReport.timeSeries.length) {
      document.heading('Comparison period data')
      document.table(['Period', 'Value', 'Events'], comparisonReport.timeSeries.map((point) => [
        point.period, `${formatNumber(point.value)} ${report.metric.unit}`, formatNumber(point.events),
      ]), [70, 65, 50])
    }
  }

  if (report.calculation) {
    const calculation = report.calculation
    document.heading('Calculation notes')
    document.paragraph(calculation.kind === 'percentage-of-reference'
      ? `Percentage-of-reference calculation. ${calculation.zeroReferencePeriods ?? 0} zero-reference periods and ${calculation.missingReferencePeriods ?? 0} periods without reference data were excluded.`
      : `Metric operation. ${calculation.zeroReferencePeriods ?? 0} zero-reference periods and ${calculation.missingReferencePeriods ?? 0} periods without reference data were excluded.`)
    if (calculation.zeroReferenceTotal) document.paragraph('The aggregate reference value is zero, so the overall percentage cannot be calculated.', 8, muted)
  }

  if (input.visualization === 'distribution') {
    document.distributionChart(report, input.gaussianOverlay)
    if (input.gaussianOverlay && report.distribution && report.distribution.observationCount >= 30 &&
      report.distribution.standardDeviation !== null && report.distribution.standardDeviation > 0 &&
      report.distribution.minimum < report.distribution.maximum) {
      document.paragraph('The Gaussian reference curve is a comparison aid; normality is not tested.', 8, muted)
    }
  } else if (input.visualization === 'line' || input.visualization === 'auto') {
    const chartData = groupedReportPeriods(input)
    document.lineChart(
      'Performance trend',
      chartData.current.map((point) => axisPeriodLabel(point.period)),
      [
        { label: 'Actual', values: chartData.current.map((point) => point.value ?? undefined), color: green },
        ...(chartData.comparison ? [{
          label: 'Comparison',
          values: chartData.comparison.map((point) => point?.value ?? undefined),
          color: [100, 127, 154] as [number, number, number],
        }] : []),
        ...(perPeriodTarget === undefined
          ? []
          : [{ label: 'Target', values: chartData.current.map(() => perPeriodTarget), color: [193, 129, 92] as [number, number, number] }]),
      ],
      report.metric.unit,
    )
  } else if (input.visualization === 'bars') {
    const chartData = groupedReportPeriods(input)
    const aligned = chartData.comparison?.some((point) => point !== undefined)
    document.barChart('Results by period', chartData.current.flatMap((point, index) => {
      const comparison = chartData.comparison?.[index]
      return [
        ...(point.value === null ? [] : [{
          label: aligned ? `${axisPeriodLabel(point.period)} · current` : axisPeriodLabel(point.period),
          value: point.value,
        }]),
        ...(aligned && comparison?.value !== null && comparison
          ? [{
            label: `${axisPeriodLabel(comparison.period)} · comparison`,
            value: comparison.value,
            comparison: true,
          }]
          : []),
      ]
    }), report.metric.unit)
  }
  if ((input.visualization === 'line' || input.visualization === 'bars' || input.visualization === 'auto') &&
    (input.teams || (report.products ?? []).length)) {
    const rows = input.teams
      ? input.teams.rows.slice(0, 12).map((row) => ({ label: row.name, value: row.value }))
      : [...(report.products ?? [])]
        .sort((left, right) => Math.abs(right.value) - Math.abs(left.value))
        .slice(0, 10)
        .map((row) => ({ label: input.productsById[row.productId] ?? row.productId, value: row.value }))
    if (rows.length) document.barChart(input.teams?.title ?? 'Product comparison', rows, report.metric.unit)
    else if (input.teams) document.heading(input.teams.title, input.teams.subtitle)
    if (input.teams?.note) document.paragraph(input.teams.note, 8, muted)
  }
  if (input.visualization === 'auto' && (report.products ?? []).length > 1) {
    const products = report.products ?? []
    const positiveTotals = (report.metric.aggregation === 'sum' || report.metric.aggregation === 'count') &&
      products.every((row) => row.value >= 0)
    if (positiveTotals) {
      const total = products.reduce((sum, row) => sum + row.value, 0)
      document.donutChart(products.map((row) => ({
        label: input.productsById[row.productId] ?? row.productId,
        value: row.value,
      })), report.metric.unit)
      document.table(['Product', 'Value', 'Share'], products.map((row) => [
        input.productsById[row.productId] ?? row.productId,
        `${formatNumber(row.value)} ${report.metric.unit}`,
        total > 0 ? `${formatNumber(row.value / total * 100)}%` : 'Not available',
      ]), [85, 55, 50])
    }
    if (input.teams) {
      document.barChart('Product comparison', products
        .slice()
        .sort((left, right) => Math.abs(right.value) - Math.abs(left.value))
        .slice(0, 10)
        .map((row) => ({ label: input.productsById[row.productId] ?? row.productId, value: row.value })), report.metric.unit)
    }
  }
  document.heading('Results by reporting period', 'Complete period-level data')
  document.table(['Period', 'Value', 'Events'], report.timeSeries.map((point) => [
    point.period, `${formatNumber(point.value)} ${report.metric.unit}`, formatNumber(point.events),
  ]), [70, 65, 50])

  if (report.distribution || report.distributionUnavailableReason) {
    document.heading('Observation distribution')
    if (!report.distribution) {
      document.paragraph(report.distributionUnavailableReason ?? 'No valid event observations are available for this selection.', 8, muted)
    } else {
      const distribution = report.distribution
      document.table(['Statistic', 'Value'], [
        ['Observations', formatNumber(distribution.observationCount)],
        ['Mean', `${formatNumber(distribution.mean)} ${report.metric.unit}`],
        ['Standard deviation', `${formatNumber(distribution.standardDeviation)} ${report.metric.unit}`],
        ['Minimum', `${formatNumber(distribution.minimum)} ${report.metric.unit}`],
        ['First quartile', `${formatNumber(distribution.firstQuartile)} ${report.metric.unit}`],
        ['Median', `${formatNumber(distribution.median)} ${report.metric.unit}`],
        ['Third quartile', `${formatNumber(distribution.thirdQuartile)} ${report.metric.unit}`],
        ['Maximum', `${formatNumber(distribution.maximum)} ${report.metric.unit}`],
      ], [85, 100])
      if (distribution.bins.length) {
        document.heading('Distribution histogram data')
        document.table(['Range', 'Observations'], distribution.bins.map((bin) => [
          `${formatNumber(bin.from)} - ${formatNumber(bin.to)} ${report.metric.unit}`, formatNumber(bin.count),
        ]), [130, 55])
      }
    }
  }

  const productRows = (report.products ?? [])
    .map((item) => [input.productsById?.[item.productId] ?? item.productId, `${formatNumber(item.value)} ${report.metric.unit}`, formatNumber(item.events)])
  if (productRows.length) {
    document.heading('Product breakdown')
    document.table(['Product', 'Value', 'Events'], productRows, [90, 55, 40])
  }

  if (input.teams) {
    document.heading(input.teams.title, input.teams.subtitle)
    if (input.teams.note) document.paragraph(input.teams.note, 8, muted)
    document.table(['Team', 'Value', 'Events'], input.teams.rows.map((row) => [
      row.name, `${formatNumber(row.value)} ${report.metric.unit}`, formatNumber(row.events),
    ]), [90, 55, 40])
  } else if (report.organizationUnits?.length) {
    document.heading('Organization unit breakdown')
    document.table(['Organization unit', 'Value', 'Events'], report.organizationUnits.map((row) => [
      row.orgUnitId, `${formatNumber(row.value)} ${report.metric.unit}`, formatNumber(row.events),
    ]), [90, 55, 40])
  }

  const locations = report.senderLocationCells ?? []
  if (locations.length || report.suppressedSenderLocationCellCount) {
    document.heading('Event locations', 'Aggregated sender-location cells shown on the report map')
    document.paragraph(`${locations.length} visible location cells · ${report.suppressedSenderLocationCellCount ?? 0} suppressed location cells. Coordinates are rounded to three decimal places.`, 8, muted)
    document.table(['Location cell', 'Latitude', 'Longitude', 'Value', 'Events'], locations.map((cell) => [
      cell.id,
      cell.latitude.toFixed(3),
      cell.longitude.toFixed(3),
      `${formatNumber(cell.value)} ${report.metric.unit}`,
      formatNumber(cell.events),
    ]), [58, 28, 28, 45, 28])
  }

  if (input.mapImage) document.imagePage(input.mapImage, 'Map as viewed', `${input.geography} · mapped event locations`)
  return document.finish()
}

export function createCombinedPerformancePdf(input: CombinedPdfReport): Blob {
  const document = new ReportDocument('COMBINED PERFORMANCE REPORT', `${input.scope} · ${input.from} to ${input.to}`)
  document.paragraph(`${input.scope} · ${input.geography} · ${input.bucket} reporting · Generated ${new Date().toLocaleString()}`, 8, muted)
  document.heading('Combined result')
  document.cards([
    { label: 'First group', value: `${formatNumber(input.left.value)} ${input.left.unit}`, detail: input.left.items.join(' + ') },
    { label: 'Second group', value: `${formatNumber(input.right.value)} ${input.right.unit}`, detail: input.right.items.join(' + ') },
    { label: 'Result', value: `${formatNumber(input.result)} ${input.resultUnit}`, detail: `${formatNumber(input.left.value)} ${input.left.unit} ${input.operator} ${formatNumber(input.right.value)} ${input.right.unit}` },
  ])
  if (input.target) {
    document.cards([
      { label: 'Combined target', value: `${formatNumber(input.target.value)} ${input.resultUnit}` },
      { label: 'Target variance', value: input.target.variance === undefined ? 'Not available' : `${input.target.variance > 0 ? '+' : ''}${formatNumber(input.target.variance)} ${input.resultUnit}` },
    ])
  }
  document.heading('Selected measures')
  document.table(['First group', 'Second group'], alignRows(input.left.items, input.right.items))
  if (input.chartUnavailableReason) document.paragraph(input.chartUnavailableReason, 8, muted)
  const periods = input.periods
  if (periods.length) {
    if (input.showChart) {
      const groups = groupChartPeriods(
        periods.map((point) => ({ period: point.period, value: point.left, events: 1 })),
        { from: input.from, to: input.to, bucket: input.bucket },
        'sum',
      )
      const periodsByKey = new Map(periods.map((point) => [point.period, point]))
      const periodKeys = chartPeriodKeys({ from: input.from, to: input.to, bucket: input.bucket })
      const chartPeriods = groups.map((group) => {
        const source = periodKeys.slice(group.startIndex, group.endIndex).flatMap((key) => {
          const point = periodsByKey.get(key)
          return point ? [point] : []
        })
        return {
          ...group,
          left: source.length ? source.reduce((total, point) => total + point.left, 0) : null,
          right: source.length ? source.reduce((total, point) => total + point.right, 0) : null,
          value: source.some((point) => point.value !== null)
            ? source.reduce((total, point) => total + (point.value ?? 0), 0)
            : undefined,
        }
      })
      document.lineChart('Group comparison over time', chartPeriods.map((point) => axisPeriodLabel(point.period)), [
        { label: 'First group', values: chartPeriods.map((point) => point.left ?? undefined), color: green },
        { label: 'Second group', values: chartPeriods.map((point) => point.right ?? undefined), color: [193, 129, 92] },
        { label: 'Result', values: chartPeriods.map((point) => point.value ?? undefined), color: [100, 127, 154] },
      ], input.resultUnit)
    }
    document.heading('Results by reporting period', 'Complete period-level group and result data')
    document.table(['Period', 'First group', 'Second group', 'Result'], periods.map((point) => [
      point.period,
      `${formatNumber(point.left)} ${input.left.unit}`,
      `${formatNumber(point.right)} ${input.right.unit}`,
      `${formatNumber(point.value)} ${input.resultUnit}`,
    ]), [38, 53, 53, 46])
  } else {
    document.heading('Results by reporting period')
    document.paragraph('No activity matched these selections and dates.', 8, muted)
  }
  return document.finish()
}

function groupedReportPeriods(input: PdfReport): {
  current: ReturnType<typeof groupChartPeriods>
  comparison?: ReturnType<typeof groupAlignedChartPeriods>
} {
  const firstPeriod = input.report.timeSeries[0]?.period ?? input.report.range?.from ?? ''
  const lastPeriod = input.report.timeSeries[input.report.timeSeries.length - 1]?.period ?? input.report.range?.to ?? firstPeriod
  const range = input.report.range ?? { from: firstPeriod, to: lastPeriod, bucket: 'day' as const }
  const current = groupChartPeriods(input.report.timeSeries, range, input.report.metric.aggregation)
  const aligned = alignedComparisonPeriods(input)
  const comparisonRange = input.comparison?.report.range
  const comparison = aligned && comparisonRange
    ? groupAlignedChartPeriods(aligned, comparisonRange, input.report.metric.aggregation)
    : undefined
  return {
    current,
    ...(comparison?.some((point) => point !== undefined) ? { comparison } : {}),
  }
}

function alignedComparisonPeriods(input: PdfReport): Array<{ period: string; value: number; events: number } | undefined> | undefined {
  const currentRange = input.report.range
  const comparisonReport = input.comparison?.report
  const comparisonRange = comparisonReport?.range
  if (!currentRange || !comparisonRange || currentRange.bucket !== comparisonRange.bucket) return undefined
  const aligned = new Map(comparisonReport.timeSeries.map((point) => [
    periodOffset(point.period, comparisonRange.from, comparisonRange.bucket),
    point,
  ]))
  return chartPeriodKeys(currentRange).map((period) =>
    aligned.get(periodOffset(period, currentRange.from, currentRange.bucket)))
}

function axisPeriodLabel(period: string): string {
  return period.split('–').map((value) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value.slice(5).replace('-', '/')
    if (/^\d{4}-\d{2}$/.test(value)) return value.slice(2).replace('-', '/')
    return value
  }).join('–')
}

function alignRows(left: string[], right: string[]): string[][] {
  return Array.from({ length: Math.max(left.length, right.length) }, (_, index) => [
    left[index] ?? '',
    right[index] ?? '',
  ])
}

function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return 'Not available'
  return new Intl.NumberFormat('en', { maximumFractionDigits: 2 }).format(value)
}

function countPeriods(from: string, to: string, bucket: NonNullable<PerformanceReport['range']>['bucket']): number {
  const start = new Date(`${from}T00:00:00.000Z`)
  const end = new Date(`${to}T00:00:00.000Z`)
  const index = (date: Date) => {
    const year = date.getUTCFullYear()
    const month = date.getUTCMonth()
    if (bucket === 'year') return year
    if (bucket === 'quarter') return year * 4 + Math.floor(month / 3)
    if (bucket === 'month') return year * 12 + month
    const day = Math.floor(date.getTime() / 86400000)
    if (bucket === 'day') return day
    return Math.floor((day - ((date.getUTCDay() + 6) % 7)) / 7)
  }
  return from <= to ? index(end) - index(start) + 1 : 0
}

function printable(value: string): string {
  return value.replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?')
}

export async function boundaryMapToPng(svg: SVGSVGElement): Promise<string> {
  const clone = svg.cloneNode(true) as SVGSVGElement
  const sourceNodes = [svg, ...Array.from(svg.querySelectorAll('*'))]
  const cloneNodes = [clone, ...Array.from(clone.querySelectorAll('*'))]
  sourceNodes.forEach((source, index) => {
    const target = cloneNodes[index]
    if (!target) return
    const computed = window.getComputedStyle(source)
    const properties = [
      'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity',
      'stroke-linecap', 'stroke-linejoin', 'opacity', 'color',
    ]
    target.setAttribute('style', properties.map((property) =>
      `${property}:${computed.getPropertyValue(property)}`).join(';'))
  })
  const bounds = svg.getBoundingClientRect()
  const width = Math.max(500, Math.round(bounds.width * 2))
  const height = Math.max(360, Math.round(bounds.height * 2))
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  const source = new XMLSerializer().serializeToString(clone)
  const image = new Image()
  const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }))
  try {
    image.src = url
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('The performance map could not be rendered for the PDF.'))
    })
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('The performance map could not be rendered for the PDF.')
    context.fillStyle = '#f3f7f2'
    context.fillRect(0, 0, width, height)
    context.drawImage(image, 0, 0, width, height)
    return canvas.toDataURL('image/png')
  } finally {
    URL.revokeObjectURL(url)
  }
}

export function downloadPdf(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function sharePdf(blob: Blob, filename: string): Promise<void> {
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    throw new Error('PDF sharing is not available in this browser. Download the PDF instead.')
  }
  const file = new File([blob], filename, { type: 'application/pdf' })
  if (!navigator.canShare({ files: [file] })) {
    throw new Error('This device cannot share PDF files. Download the PDF instead.')
  }
  await navigator.share({ files: [file], title: filename })
}
