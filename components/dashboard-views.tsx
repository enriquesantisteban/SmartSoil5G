'use client'

import { useMemo, useState } from 'react'
import { Check, CloudRain, Download, Droplets, Printer, Thermometer, Wind, Zap } from 'lucide-react'
import type { DenodlMeasurementKey, DenodlSnapshot, HydroBallProbe, WeatherDay, WeatherForecast } from '@/lib/smartsoil-data'

type ProbeSnapshot = { probe: HydroBallProbe; snapshot: DenodlSnapshot }
type MetricAggregate = { average: number; min: number; max: number; count: number } | null
