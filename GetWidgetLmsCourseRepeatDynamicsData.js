/**
 * @function GetWidgetLmsCourseRepeatDynamicsData
 * @memberof Websoft.HCM.Analytics
 * @description Возвращает данные для виджета "Динамика повторных прохождений" (LMS/course)
 * @author BG 
 * @param {string[]} object_items ID объектов
 * @param {date} start_date Начало диапазона
 * @param {date} finish_date Конец диапазона
 * @param {oItem[]} structure_items ID подразделений и сотрудников
 * @param {string} group Период рассчета ( minute, dekaminute, hour, day, week, month, year, all )
 * @returns {ReturnActivityVariation}
 */
function GetWidgetLmsCourseRepeatDynamicsData(object_items, start_date, finish_date, structure_items, group)
{
	// === ИНИЦИАЛИЗАЦИЯ ОБЪЕКТА ОТВЕТА ===
	var oRes = tools.get_code_library_result_object();
	oRes.data = {};
	oRes.data.total = {};
	
	// === ПРОВЕРКА ПРАВ ДОСТУПА ===
	if(!hasAccess())
	{
		oRes.error = 403;
		oRes.errorText = "Access forbidden";
		return oRes;
	}

	try
	{
		// === ФОРМИРОВАНИЕ МАССИВА УСЛОВИЙ ФИЛЬТРАЦИИ ===
		var arrConds = [];
		try
		{
			// Условие по ID курсов (object_items)
			if (object_items != undefined && object_items.length > 0) {
				arrConds.push("MatchSome($elem/course_id, (" + object_items.join(",") + "))");  
			}
		}
		catch(err)
		{
			oRes.data.warning = err;
		}

		// === ДОБАВЛЕНИЕ УСЛОВИЙ ПО СТРУКТУРЕ (подразделения/сотрудники) ===
		var oCollaborators = GetCollaboratorsByStructureItems(structure_items);
		if(oCollaborators.condition != "")
			arrConds.push(oCollaborators.condition);

		// === ФОРМИРОВАНИЕ УСЛОВИЙ ПО ДАТЕ ===
		var oDateConds = get_date_conds(start_date, finish_date, "last_usage_date");
// oRes.data.data_cond = oDateConds
		
		// === ОБЪЕДИНЕНИЕ ВСЕХ УСЛОВИЙ ДЛЯ ТЕКУЩЕГО ПЕРИОДА ===
		var arrCurConds = ArrayUnion(arrConds, oDateConds.current);
		
		// === ФОРМИРОВАНИЕ И ВЫПОЛНЕНИЕ XQUERY-ЗАПРОСА ДЛЯ ТЕКУЩЕГО ПЕРИОДА ===
		var sConds = (ArrayOptFirstElem(arrCurConds) != undefined) ? " where " + ArrayMerge(arrCurConds, "This", " and ") : "";
// oRes.data.cur_cond = sConds
		var sReqLearn = "for $elem in learnings" + sConds + " return $elem";
		var arrCurrPeriodLearnings = tools.xquery(sReqLearn);
		
		// === РАСЧЁТ МЕТРИК ТЕКУЩЕГО ПЕРИОДА ===
		// iCurrCount - общее количество записей, iCurSolidCount - уникальные курсы
		// Разница = количество повторных прохождений
		var iCurrCount = ArrayCount(arrCurrPeriodLearnings);
		var iCurSolidCount = ArrayCount(ArraySelectDistinct(arrCurrPeriodLearnings, "This.course_id.Value"));
		if(iCurrCount > 0)
		{
			oRes.data.total.current = iCurrCount - iCurSolidCount;
		}

		// === ОБРАБОТКА ПРЕДЫДУЩЕГО ПЕРИОДА (ЕСЛИ ЕСТЬ) ===
		var bHasPrevious = (ArrayOptFirstElem(oDateConds.previous)!= undefined);
		var arrPreviousPeriodLearnings = [];
		var iDiff;
		if(bHasPrevious)
		{
			arrCurConds = ArrayUnion(arrConds, oDateConds.previous);
			
			sConds = " where " + ArrayMerge(arrCurConds, "This", " and ");
// oRes.data.prev_cond = sConds
			sReqLearn = "for $elem in learnings" + sConds + " return $elem";
			arrPreviousPeriodLearnings = tools.xquery(sReqLearn);
			iCurrCount = ArrayCount(arrPreviousPeriodLearnings);
			iCurSolidCount = ArrayCount(ArraySelectDistinct(arrPreviousPeriodLearnings, "This.course_id.Value"));
			if(iCurrCount > 0)
			{
				oRes.data.total.previous = iCurrCount - iCurSolidCount;

				// === РАСЧЁТ РАЗНИЦЫ МЕЖДУ ПЕРИОДАМИ ===
				if(oRes.data.total.HasProperty("current"))
				{
					iDiff = oRes.data.total.current - oRes.data.total.previous;
					oRes.data.difference = {
						value: Math.abs(iDiff),
						trend: (iDiff > 0 ? "up" : (iDiff < 0 ? "down" : "none"))
					};
					if(oRes.data.total.previous != 0 ) 
						oRes.data.difference.percents = 100.0 * Real(Math.abs(iDiff))/Real(oRes.data.total.previous);
				}
			}
			else
				bHasPrevious = false;
		}
		
		// === РАННИЙ ВЫХОД, ЕСЛИ НЕТ ДАННЫХ ПО ТЕКУЩЕМУ ПЕРИОДУ ===
		if(!oRes.data.total.HasProperty("current")) 
			return oRes;
		
		// === ГРУППИРОВКА ДАННЫХ ПО ВРЕМЕННОМУ ИНТЕРВАЛУ ===
		var oGrouping = make_time_grouping(group, oDateConds.previous_date, start_date, finish_date, ArrayUnion(arrPreviousPeriodLearnings, arrCurrPeriodLearnings), "last_usage_date")
 // oRes.data.grouping = oGrouping;

		var arrGroups = oGrouping.groups;
		
		// === ИЗВЛЕЧЕНИЕ ДАННЫХ С ДОБАВЛЕНИЕМ ID ГРУППЫ ДЛЯ АГРЕГАЦИИ ===
		var arrPrevResLearning = ArrayExtract(arrPreviousPeriodLearnings, "({id: (''+This.id.Value), timestamp: This.last_usage_date.Value, course_id: This.course_id.Value, group_id: " + oGrouping.eval_group_id + "})")
// oRes.data.array_prev = arrPrevResLearning;
		var arrResLearning = ArrayExtract(arrCurrPeriodLearnings, "({id: (''+This.id.Value), timestamp: This.last_usage_date.Value, course_id: This.course_id.Value, group_id: " + oGrouping.eval_group_id + "})")
// oRes.data.array = arrResLearning;

		// === ПОСТРОЧНЫЙ РАСЧЁТ МЕТРИК ДЛЯ КАЖДОЙ ВРЕМЕННОЙ ГРУППЫ ===
		var arrGrupLearning, arrGrupLearningPass, iDiffValue;
		for(oGroup in arrGroups)
		{
			// --- Расчёт для текущего периода в группе ---
			arrGrupLearning = ArraySelect(arrResLearning, "This.group_id == oGroup.group_id");
			iCurrCount = ArrayCount(arrGrupLearning);
			iCurSolidCount = ArrayCount(ArraySelectDistinct(arrGrupLearning, "This.course_id"));
			if(iCurrCount > 0)
			{
				oGroup.current.value = iCurrCount - iCurSolidCount;
			}
			
			// --- Расчёт для предыдущего периода в группе ---
			arrGrupLearning = ArraySelect(arrPrevResLearning, "This.group_id == oGroup.previous_group_id");
			iCurrCount = ArrayCount(arrGrupLearning);
			iCurSolidCount = ArrayCount(ArraySelectDistinct(arrGrupLearning, "This.course_id"));
			if(iCurrCount > 0)
			{
				oGroup.previous.value = iCurrCount - iCurSolidCount;
				
				// --- Расчёт дельты и тренда внутри группы ---
				iDiff = oGroup.current.value - oGroup.previous.value;
				iDiffValue = Math.abs(iDiff);
				oGroup.difference = {
					value: iDiffValue,
					trend: (iDiff > 0 ? "up" : (iDiff < 0 ? "down" : "none"))
				};
				if(oGroup.previous.value != 0) // != 0 для real/float
					oGroup.difference.percents = 100.0*Real(iDiffValue)/Real(oGroup.previous.value);
			}
		}
		oRes.data.items = arrGroups;
		
		// === ОСВОБОЖДЕНИЕ ПАМЯТИ: СБРОС ССЫЛОК НА КРУПНЫЕ ОБЪЕКТЫ ===
		oCollaborators = undefined;
		arrGroups = undefined;
		oGrouping = undefined;
		arrCurrPeriodLearnings = undefined;
		arrPreviousPeriodLearnings = undefined;
		arrResLearning = undefined;
		arrPrevResLearning = undefined;
	}
	catch(err)
	{
		// === ОБРАБОТКА НЕПРЕДВИДЕННЫХ ОШИБОК ===
		oRes.error = 501;
		oRes.errorText = err;
		alert("ERROR: libAnalytics: GetWidgetLmsCourseRepeatDynamicsData: " + err)
	}

	return oRes;
}