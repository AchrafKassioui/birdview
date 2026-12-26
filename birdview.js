////////////////////////////////////////////////////////////////////////
//
// Birdview.js
// 3.2
// Updated: 26 Dec 2026
// Published: 20 May 2017
//
// www.achrafkassioui.com/birdview/
//
// Copyright (C) 2017-2027 Achraf Kassioui
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or any
// later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// https://www.gnu.org/licenses/gpl-3.0.en.html
//
////////////////////////////////////////////////////////////////////////

(function(root, factory){
    if(typeof define === 'function' && define.amd){
        define([], function(){
            return factory(root);
        });
    }else if(typeof exports === 'object'){
        module.exports = factory(root);
    }else{
        root.birdview = factory(root);
    }
})(typeof global !== 'undefined' ? global : typeof window !== 'undefined' ? window : this, function(window){
    'use strict';

    ////////////////////////////////////////////////////////////////////////
    //
    // State
    //
    ////////////////////////////////////////////////////////////////////////

    var birdview = {};
    var settings;

    var html = document.documentElement;
    var body = document.body;
    var overlay;
    var goToTop;
    var button;
    var pageWatcher;
    var titles;

    // state machine: page, opening, map, closing. Changed by go()
    var state = 'page';
    var paused = false;
    var watcher = null;

    var page = { top: 0, left: 0, width: '', offsetWidth: 0, height: 0, below: 0, offset: 0, windowWidth: 0 };

    var fades = [];

    var turnedOnAt = 0;

    // Initial scroll positions of the page and the map
    var origin = { page: 0, map: 0 };

    var spring = {
        now: { scale: 1, x: 0, y: 0 },
        speed: { scale: 0, x: 0, y: 0 },
        target: { scale: 1, x: 0, y: 0 },
        animations: [],
        frame: 0
    };

    var map = null;

    var touch = {
        startX: 0,
        startY: 0,
        startSpan: 0,
        pinch: null,
        zoomed: false,
        count: 0,
        began: 0,
        moved: false
    };

    // Call to finish the current drag
    var drag = null;

    // Give Safari a frame to draw the initial scale on long pages
    var waitFirstFrame = true;

    var supports = 'ResizeObserver' in window && 'closest' in Element.prototype;

    ////////////////////////////////////////////////////////////////////////
    //
    // Default settings
    //
    ////////////////////////////////////////////////////////////////////////

    // Private settings
    var originX = 50;           // horizontal alignment of the map (0 left, 50 center, 100 right)
    var minFit = 0.85;          // minimum fraction of the requested zoom allowed to fit the page
    
    var defaults = {
        shortcut: 90,             // keyboard shortcut (90 for Z)
        button: true,             // show the built-in button
        buttonText: 'Birdview',   // button label
        goToTop: true,            // show a button to the top of the page beside the built-in button
        adaptiveButton: true,     // use a light button on dark backgrounds
        overlay: true,            // show the overlay and its controls
        overlayTransition: 0.3,   // fade duration in seconds
        margin: 8,                // overlay margin in pixels
        stiffness: 300,           // higher values speed up the spring, 0 skips the animation
        zoom: 0.20,               // map scale for long pages (0.20 for 20%)
        titles: true,             // show section titles from data-birdview-title
        fadeFixed: true,          // fade out fixed elements while viewing the map
        callbackStart: null,      // called before zooming out, optionally returns a Promise for Birdview to await
        callbackEnd: null,        // called when the page returns to full size
        touch: true               // enable pinch and tap gestures
    };

    ////////////////////////////////////////////////////////////////////////
    //
    // Buttons
    //
    ////////////////////////////////////////////////////////////////////////

    function createButtons(){
        button = document.createElement('button');
        button.type = 'button';
        button.innerText = settings.buttonText;
        button.id = 'birdview_auto_generated_button';
        button.classList.add('birdview_toggle');
        html.appendChild(button);
        if(settings.goToTop){
            goToTop = document.createElement('button');
            goToTop.type = 'button';
            goToTop.id = 'birdview_auto_generated_go_to_top';
            goToTop.className = 'birdview_at_top';
            goToTop.title = 'Top of the page';
            goToTop.setAttribute('aria-label', goToTop.title);
            html.appendChild(goToTop);
        }
        updateButtons();

        window.addEventListener('scroll', updateButtons, {passive: true});
        window.addEventListener('resize', updateButtons);
        pageWatcher = new ResizeObserver(updateButtons);
        pageWatcher.observe(body);
        pageWatcher.observe(button, {box: 'border-box'});
        if(settings.adaptiveButton) followBackdrop();
    }

    function updateButtons(){
        if(!button || state !== 'page') return;
        button.classList.toggle('birdview_page_fits', pageFits());
        if(!goToTop) return;
        goToTop.classList.toggle('birdview_at_top', window.scrollY <= 0);
        // Beside the Birdview button, whatever its text
        goToTop.style.right = html.clientWidth - button.getBoundingClientRect().left + 8 + 'px';
    }

    function removeButtons(){
        if(!button) return;
        window.removeEventListener('scroll', updateButtons, {passive: true});
        window.removeEventListener('resize', updateButtons);
        pageWatcher.disconnect();
        button.remove();
        if(goToTop) goToTop.remove();
        button = null;
        goToTop = null;
    }

    function scrollToTop(){
        var reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: 0, behavior: reduced ? 'instant' : 'smooth' });
    }

    // Adaptive button
    var backdropWatcher = null;
    var backdropFrame = 0;

    function isDark(color){
        var parts = color.match(/[\d.]+/g);
        if(!parts || parts.length < 3) return null;
        if(parts.length > 3 && Number(parts[3]) < 0.5) return null;
        var luminance = (0.2126 * parts[0] + 0.7152 * parts[1] + 0.0722 * parts[2]) / 255;
        return luminance < 0.4;
    }

    // Sample the background under the center of the button
    function updateBackdrop(){
        backdropFrame = 0;
        if(!button || zoomedOut()) return;
        var box = button.getBoundingClientRect();
        var stack = document.elementsFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        var dark = false;
        for(var i = 0; i < stack.length; i++){
            if(stack[i] === button || (overlay && overlay.contains(stack[i]))) continue;
            var found = isDark(getComputedStyle(stack[i]).backgroundColor);
            if(found !== null){
                dark = found;
                break;
            }
        }
        button.classList.toggle('birdview_on_dark', dark);
        if(goToTop) goToTop.classList.toggle('birdview_on_dark', dark);
    }

    function checkBackdrop(){
        if(!backdropFrame) backdropFrame = requestAnimationFrame(updateBackdrop);
    }

    function followBackdrop(){
        backdropWatcher = new MutationObserver(checkBackdrop);
        backdropWatcher.observe(html, {attributes: true, attributeFilter: ['class', 'style']});
        backdropWatcher.observe(body, {attributes: true, attributeFilter: ['class', 'style']});
        window.addEventListener('scroll', checkBackdrop, {passive: true});
        window.addEventListener('resize', checkBackdrop);
        window.addEventListener('load', checkBackdrop);
        document.addEventListener('transitionend', checkBackdrop);
        checkBackdrop();
    }

    function unfollowBackdrop(){
        if(backdropWatcher) backdropWatcher.disconnect();
        backdropWatcher = null;
        cancelAnimationFrame(backdropFrame);
        backdropFrame = 0;
        window.removeEventListener('scroll', checkBackdrop, {passive: true});
        window.removeEventListener('resize', checkBackdrop);
        window.removeEventListener('load', checkBackdrop);
        document.removeEventListener('transitionend', checkBackdrop);
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Overlay
    //
    ////////////////////////////////////////////////////////////////////////

    function showOverlay(){
        if(!settings.overlay) return;
        if(!overlay){
            overlay = document.createElement('div');
            overlay.id = 'birdview_auto_generated_overlay';
            overlay.style.setProperty('--birdview-fade', settings.overlayTransition + 's');
            overlay.style.setProperty('--birdview-margin', settings.margin + 'px');
            html.appendChild(overlay);
            overlay.offsetHeight;
        }
        overlay.classList.toggle('birdview_on_dark', darkPage());
        overlay.classList.remove('fading');
        overlay.classList.add('show', 'held');
        overlay.classList.remove('frame_ready');
        overlay.replaceChildren();

        var header = document.createElement('div');
        header.className = 'birdview_header';

        if(location.pathname != '/'){
            var crumbs = document.createElement('div');
            crumbs.className = 'birdview_crumbs';
            var home = document.createElement('a');
            home.href = '/';
            home.innerText = 'Home';
            crumbs.appendChild(home);
            var here = document.createElement('div');
            here.className = 'birdview_here';
            here.appendChild(document.createTextNode('/'));
            var title = document.createElement('a');
            title.href = window.location.href;
            title.innerText = document.title;
            here.appendChild(title);
            crumbs.appendChild(here);
            header.appendChild(crumbs);
        }

        var close = document.createElement('button');
        close.type = 'button';
        close.innerText = 'X';
        close.title = 'Close Birdview';
        close.classList.add('birdview_toggle');
        header.appendChild(close);
        overlay.appendChild(header);

        // Show keyboard/pinch shortcut until the visitor uses them
        var hint = '';
        if(learned()){
        }else if(matchMedia('(any-hover: hover) and (any-pointer: fine)').matches){
            hint = String.fromCharCode(settings.shortcut) + ' to toggle';
        }else if(settings.touch && matchMedia('(any-pointer: coarse)').matches){
            hint = 'Pinch to toggle';
        }
        if(hint){
            var help = document.createElement('span');
            help.innerText = hint;
            overlay.appendChild(help);
        }

        showFrame();
    }
    
    function learned(){
        try{ return localStorage.getItem('birdview_learned') === '1'; }catch(error){ return false; }
    }

    function learn(){
        try{ localStorage.setItem('birdview_learned', '1'); }catch(error){}
    }

    // The frame fades out with the overlay
    function fadeOverlay(){
        if(!overlay) return;
        clearTimeout(frameTimer);
        var children = Array.prototype.slice.call(overlay.children);
        for(var i = 0; i < children.length; i++){
            if(!children[i].classList.contains('birdview_frame')) children[i].remove();
        }
        overlay.classList.remove('frame_ready');
        overlay.classList.add('fading');
    }

    function hideOverlay(){
        if(overlay) overlay.remove();
        overlay = null;
    }

    function darkPage(){
        var colors = [getComputedStyle(html).backgroundColor, getComputedStyle(body).backgroundColor];
        for(var i = 0; i < colors.length; i++){
            var dark = isDark(colors[i]);
            if(dark !== null) return dark;
        }
        return false;
    }

    function removeInterface(){
        unfollowBackdrop();
        removeButtons();
        if(overlay) overlay.remove();
        removeTitles();
        overlay = null;
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Frame
    //
    ////////////////////////////////////////////////////////////////////////

    function showFrame(){
        var frame = document.createElement('button');
        frame.type = 'button';
        frame.className = 'birdview_frame';
        frame.title = 'Drag to move, click to land';
        frame.addEventListener('pointerdown', grabFrame, false);
        overlay.appendChild(frame);
        placeEdges();
    }

    function placeEdges(){
        if(!overlay || !map) return;
        var width = page.offsetWidth * map.scale;
        var right = (html.clientWidth - width) * originX / 100 + width - settings.margin;
        overlay.style.setProperty('--birdview-map-right', right + 'px');
        overlay.style.setProperty('--birdview-map-left', (right - width) + 'px');
        overlay.classList.toggle('birdview_fits', map.fits);
        placeFrame();
    }

    function frameShown(){
        return !!(map && !map.fits);
    }

    // Viewport height with the browser toolbars visible
    var frameVisible = 0;
    var mapStill = false;
    var scrollTimeline = !!(window.CSS && CSS.supports && CSS.supports('animation-timeline: scroll()'));

    function smallestWindowHeight(){
        var probe = document.createElement('div');
        probe.style.cssText = 'position: fixed; top: 0; height: 100vh; height: 100svh; visibility: hidden; pointer-events: none';
        html.appendChild(probe);
        var height = Math.min(probe.offsetHeight, windowSize().height);
        probe.remove();
        return height;
    }

    function frameGeometry(){
        var visible = frameVisible || windowSize().height;
        var height = visible * map.scale;
        var range = Math.max(1, Math.ceil(mapHeight()) - window.innerHeight);
        return {
            height: height,
            range: range,
            travel: Math.max(1, (overlay ? overlay.clientHeight : visible - edge() * 2) - height),
            progress: Math.min(1, Math.max(0, window.scrollY / range))
        };
    }

    // The page, map and frame share a scroll position expressed as a fraction from 0 to 1
    function pageScrollAt(progress){
        return progress * Math.max(0, pageHeight() - windowSize().height);
    }

    function progressAt(pageScroll){
        var range = pageHeight() - windowSize().height;
        return range > 0 ? Math.min(1, Math.max(0, pageScroll / range)) : 0;
    }

    function placeFrame(progress, geometry){
        if(!overlay || !zoomedOut() || !map) return;
        geometry = geometry || frameGeometry();
        var frame = overlay.querySelector('.birdview_frame');
        if(!frame) return;
        // The CSS scroll animation moves the frame, except while zooming or dragging
        var placed = typeof progress === 'number' || !scrollTimeline || !mapStill;
        if(placed) frame.style.setProperty('transform', 'translateY(' + ((typeof progress === 'number' ? progress : geometry.progress) * geometry.travel) + 'px)', 'important');
        else frame.style.removeProperty('transform');
        var height = geometry.height + 'px';
        if(overlay.style.getPropertyValue('--birdview-frame-height') !== height) overlay.style.setProperty('--birdview-frame-height', height);
    }

    var frameTimer = 0;
    var preparing = null;
    var pending = null;
    var nudging = false;

    function showFrameLater(duration){
        clearTimeout(frameTimer);
        if(!zoomedOut()) return;
        frameTimer = setTimeout(function(){
            if(zoomedOut() && overlay) overlay.classList.add('frame_ready');
        }, duration * 0.4);
    }

    // Wait for the scroll timeline to match the frame before handing control back to CSS
    function handToScroll(tries){
        tries = tries || 0;
        var frame = overlay && overlay.querySelector('.birdview_frame');
        var drawn = frame && scrollTimeline && frame.getAnimations ? frame.getAnimations()[0] : null;
        var agreed = !drawn || !drawn.effect || Math.abs((drawn.effect.getComputedTiming().progress || 0) - frameGeometry().progress) < 0.0005;
        if(agreed || tries > 10){
            mapStill = true;
            placeFrame();
            return;
        }
        requestAnimationFrame(function(){
            if(zoomedOut()) handToScroll(tries + 1);
        });
    }

    // Frame drag
    function grabFrame(e){
        if(e.button !== 0 || !zoomedOut()) return;
        e.preventDefault();
        var frame = e.currentTarget;
        // Measure once for the entire drag
        var geometry = frameGeometry();
        var drawn = scrollTimeline && frame.getAnimations ? frame.getAnimations()[0] : null;
        // Start the drag where the frame appears on screen
        if(drawn && drawn.effect && mapStill) geometry.progress = drawn.effect.getComputedTiming().progress || 0;
        var startY = e.clientY;
        var startScroll = window.scrollY;
        var offset = 0;
        var moved = false;
        frame.setPointerCapture(e.pointerId);
        frame.classList.add('dragging');
        placeFrame(geometry.progress, geometry);
        // Use the latest pointer position at each refresh
        var pointerY = startY;
        var dragFrame = 0;
        function move(event){
            if(Math.abs(event.clientY - startY) > 3) moved = true;
            pointerY = event.clientY;
            if(!dragFrame) dragFrame = requestAnimationFrame(follow);
        }
        function follow(){
            dragFrame = 0;
            var progress = Math.min(1, Math.max(0, geometry.progress + (pointerY - startY) / geometry.travel));
            offset = progress * geometry.range - startScroll;
            body.style.transform = transformOf({ scale: spring.now.scale, x: spring.now.x, y: spring.now.y - offset });
            if(titles) titles.style.transform = 'translateY(' + (-offset) + 'px)';
            placeFrame(progress, geometry);
        }
        function finish(){
            if(dragFrame){
                cancelAnimationFrame(dragFrame);
                follow();
            }
            drag = null;
            frame.classList.remove('dragging');
            frame.removeEventListener('pointermove', move, false);
            frame.removeEventListener('pointerup', release, false);
            frame.removeEventListener('pointercancel', release, false);
            if(offset){
                window.scrollTo(window.scrollX, startScroll + offset);
                render();
                if(titles) titles.style.transform = '';
            }
            placeFrame();
        }
        function release(event){
            finish();
            if(moved || event.type !== 'pointerup') return;
            exitBirdview();
        }
        drag = finish;
        frame.addEventListener('pointermove', move, false);
        frame.addEventListener('pointerup', release, false);
        frame.addEventListener('pointercancel', release, false);
    }

    function endDrag(){
        if(drag) drag();
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Section titles
    //
    ////////////////////////////////////////////////////////////////////////

    var labels = new Map();
    var titlesFrame = 0;

    function showTitles(){
        titlesFrame = 0;
        if(state === 'map') flyTitles([]);
    }

    // Titles follow their sections but stay the same size during the zoom
    function flyTitles(path){
        var flights = [];
        if(!settings.titles || state === 'page') return flights;
        if(!titles){
            titles = document.createElement('div');
            titles.id = 'birdview_auto_generated_titles';
            titles.setAttribute('aria-hidden', 'true');
            html.appendChild(titles);
        }
        var previous = labels;
        labels = new Map();
        titles.classList.toggle('birdview_on_dark', darkPage());
        var gap = settings.margin + 12;
        var width = page.left + map.x - 8 - gap;
        if(width < 24){
            titles.replaceChildren();
            return flights;
        }
        var now = spring.now;
        var end = path.length ? spring.target : now;
        var frame = body.getBoundingClientRect();
        var left = frame.left + window.scrollX + end.x - now.x - 8 - width;
        var top = frame.top + window.scrollY + end.y - now.y;
        var first = path[0];
        var last = path[path.length - 1];
        var viewTop = window.scrollY - 100;
        var viewBottom = window.scrollY + windowSize().height + 100;
        // Measure every section and moving title before changing any of them
        var sections = [];
        body.querySelectorAll('[data-birdview-title]').forEach(function(element){
            var text = element.getAttribute('data-birdview-title');
            if(!text || !element.getClientRects().length) return;
            var down = (element.getBoundingClientRect().top - frame.top) / now.scale;
            if(path.length > 1){
                var from = top + first.y - end.y + first.scale * down;
                var to = top + last.y - end.y + last.scale * down;
                if(Math.max(from, to) < viewTop || Math.min(from, to) > viewBottom) return;
            }
            var title = previous.get(element);
            sections.push({ element: element, text: text, down: down, title: title, seen: title && !path.length ? title.getBoundingClientRect().top + window.scrollY : 0 });
        });
        var fragment = document.createDocumentFragment();
        var reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        sections.forEach(function(section){
            var title = section.title;
            var destination = top + end.scale * section.down;
            if(!title){
                title = document.createElement('div');
                title.className = 'birdview_title';
                fragment.appendChild(title);
            }else{
                previous.delete(section.element);
                var shift = section.seen - destination;
                if(!path.length && Math.abs(shift) > 1 && !reduced) slide(title, shift);
            }
            labels.set(section.element, title);
            if(title.textContent !== section.text) title.textContent = section.text;
            title.style.top = destination + 'px';
            title.style.left = left + 'px';
            title.style.width = width + 'px';
            if(path.length < 2) return;
            var keyframes = path.map(function(point){
                return { transform: 'translate(' + (point.x - end.x) + 'px, ' + (point.y - end.y + (point.scale - end.scale) * section.down) + 'px)' };
            });
            flights.push(title.animate(keyframes, { duration: (path.length - 1) / 60 * 1000, easing: 'linear' }));
        });
        previous.forEach(function(title){ title.remove(); });
        titles.appendChild(fragment);
        titles.style.height = html.style.height;
        return flights;
    }

    // Move a title from where it is on screen to its new place
    function slide(title, shift){
        var correction = title.animate([
            { transform: 'translateY(' + shift + 'px)' },
            { transform: 'translateY(0px)' }
        ], { duration: 240, easing: 'ease-in-out' });
        // Give the browser a frame to paint the starting position after layout.
        correction.pause();
        requestAnimationFrame(function(){
            if(state === 'map') correction.play();
            else correction.cancel();
        });
    }

    function scheduleTitles(){
        if(!titlesFrame) titlesFrame = requestAnimationFrame(showTitles);
    }

    function removeTitles(){
        cancelAnimationFrame(titlesFrame);
        titlesFrame = 0;
        labels.clear();
        if(titles) titles.remove();
        titles = null;
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Measurements
    //
    ////////////////////////////////////////////////////////////////////////

    function windowSize(){
        var visual = window.visualViewport;
        return visual ? { width: visual.width, height: visual.height } : { width: html.clientWidth, height: html.clientHeight };
    }

    function measurePage(){
        page.left = body.getBoundingClientRect().left + window.scrollX;
        page.width = getComputedStyle(body).width;
        page.offsetWidth = body.offsetWidth;
        page.windowWidth = html.clientWidth;
        page.height = html.scrollHeight;
    }

    function firstBlock(){
        return Array.prototype.find.call(body.children, function(child){
            return child.offsetHeight && !/absolute|fixed/.test(getComputedStyle(child).position);
        });
    }

    // In the map layout, the body contains the margins at both ends of the page
    function measureEnds(){
        var first = firstBlock();
        var before = first ? first.getBoundingClientRect().top : 0;
        page.offset = 0;
        setLayout('map', page.height);
        // Keep the content in place when the body's margin and the content's no longer merge
        page.offset = first ? before - first.getBoundingClientRect().top : 0;
        body.style.top = page.offset + 'px';
        page.top = body.getBoundingClientRect().top + window.scrollY;
        page.below = page.height - page.top - body.offsetHeight;
    }

    function pageHeight(){
        return page.top + body.offsetHeight + page.below;
    }

    function edge(){
        return settings.overlay ? settings.margin : 0;
    }

    function fitScale(){
        return ((frameVisible || smallestWindowHeight()) - edge() * 2) / pageHeight();
    }

    // If the page almost fits, zoom out a little further to avoid a short scroll
    function mapScale(){
        var fit = fitScale();
        return Math.min(1, fit >= settings.zoom * minFit ? fit : settings.zoom);
    }

    function mapZoom(){
        var scale = mapScale();
        return {
            scale: scale,
            fits: scale <= fitScale() + 0.0001,
            x: (html.clientWidth - page.offsetWidth * scale) * originX / 100 - page.left,
            y: page.top * scale - page.top + Math.max(edge(), (windowSize().height - pageHeight() * scale) / 2)
        };
    }

    function mapHeight(){
        return Math.max(pageHeight() * map.scale + edge() * 2, windowSize().height);
    }

    function clampScroll(scrollY, documentHeight){
        return Math.round(Math.min(Math.max(scrollY, 0), Math.max(0, documentHeight - windowSize().height)));
    }

    // Convert a screen position to a point in the unscaled body
    function bodyPointAt(screenY){
        var top = page.top + spring.now.y - window.scrollY;
        return (screenY - top) / spring.now.scale;
    }

    function atNativeScale(){
        return !window.visualViewport || Math.abs(window.visualViewport.scale - 1) < 0.01;
    }

    function distanceBetween(a, b){
        var dx = a.x - b.x;
        var dy = a.y - b.y;
        return Math.sqrt(dx * dx + dy * dy);
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Document height and scroll range
    //
    ////////////////////////////////////////////////////////////////////////

    function setLayout(next, documentHeight){
        var on = next === 'map';
        body.style.position = on ? 'absolute' : '';
        body.style.top = on ? page.offset + 'px' : '';
        body.style.left = on ? '0' : '';
        body.style.width = on ? page.width : '';
        html.style.height = on ? Math.ceil(documentHeight) + 'px' : '';
        // Keep the browser from adjusting the scroll position as the layout changes
        html.style.overflowAnchor = on ? 'none' : '';
        return Math.ceil(documentHeight);
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Fixed elements
    //
    ////////////////////////////////////////////////////////////////////////

    // A transform on the <body> breaks position: fixed
    // See: https://www.achrafkassioui.com/blog/position-fixed-and-css-transforms/
    function fadeFixedElements(out){
        if(!settings.fadeFixed) return;
        if(!out){
            fades.forEach(function(fade){
                if(fade.playbackRate > 0) fade.reverse();
            });
            return;
        }
        var faded = [];
        var elements = Array.prototype.slice.call(body.querySelectorAll('*'));
        if(button) elements.push(button);
        if(goToTop) elements.push(goToTop);
        elements.forEach(function(element){
            var style = getComputedStyle(element);
            if(style.position !== 'fixed' || style.display === 'none') return;
            if(faded.some(function(parent){ return parent.contains(element); })) return;
            faded.push(element);
            var fading = fades.filter(function(fade){ return fade.effect.target === element; })[0];
            if(fading){
                if(fading.playbackRate < 0) fading.reverse();
                return;
            }
            var fade = element.animate([{ opacity: 0 }], { duration: settings.overlayTransition * 1000, easing: 'ease', fill: 'forwards' });
            fade.onfinish = function(){
                if(fade.playbackRate > 0) return;
                fade.cancel();
                fades.splice(fades.indexOf(fade), 1);
            };
            fades.push(fade);
        });
    }

    function removeFades(){
        fades.forEach(function(fade){ fade.cancel(); });
        fades = [];
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Zoom spring
    //
    ////////////////////////////////////////////////////////////////////////

    function transformOf(state){
        return 'translate(' + state.x + 'px, ' + state.y + 'px) scale(' + state.scale + ')';
    }

    function render(){
        body.style.transformOrigin = '0 0';
        body.style.transition = 'none';
        body.style.transform = transformOf(spring.now);
    }

    // Critically damped spring
    function springAt(time){
        var rate = Math.sqrt(settings.stiffness);
        var decay = Math.exp(-rate * time);
        var state = { now: {}, speed: {} };
        for(var key in spring.now){
            var offset = spring.now[key] - spring.target[key];
            var pull = spring.speed[key] + rate * offset;
            state.now[key] = spring.target[key] + (offset + pull * time) * decay;
            state.speed[key] = (spring.speed[key] - rate * pull * time) * decay;
        }
        return state;
    }

    // Compare translation and scale in pixels
    function resting(state){
        var size = Math.max(page.offsetWidth, windowSize().height);
        for(var key in state.now){
            var pixels = key === 'scale' ? size : 1;
            if(Math.abs(state.now[key] - spring.target[key]) * pixels > 0.25 || Math.abs(state.speed[key]) * pixels > 5) return false;
        }
        return true;
    }

    // If callbackStart returns a promise, the zoom waits for it
    function flyWhenReady(target){
        var ready = preparing;
        preparing = null;
        if(!ready || !ready.then) return fly(target);
        var wait = pending = {};
        ready.then(function(){
            if(wait === pending) fly(target);
        }, function(error){
            console.error(error);
            if(wait === pending) nudge();
        });
    }

    // Zoom out by 5% and spring back: Birdview was called but can't open
    function nudge(){
        var push = -0.05 * Math.E * Math.sqrt(settings.stiffness);
        var middle = windowSize().height / 2;
        spring.speed = { scale: push, x: -push * page.offsetWidth / 2, y: -push * bodyPointAt(middle) };
        nudging = true;
        exitBirdview(middle);
    }

    // Sample the spring at 60 Hz to generate animation keyframes
    function fly(target){
        stopSpring();
        spring.target = copy(target);
        var path = [];
        var state = { now: spring.now, speed: spring.speed };
        if(settings.stiffness > 0){
            for(var time = 0; !resting(state) && time < 5; time += 1 / 60){
                state = springAt(time);
                path.push(state.now);
            }
        }
        if(path.length < 2) return land();
        path[path.length - 1] = copy(spring.target);
        var follow = flyTitles(path);
        body.style.transformOrigin = '0 0';
        body.style.transition = 'none';
        body.style.transform = transformOf(spring.target);
        var zoom = body.animate(path.map(function(point){ return { transform: transformOf(point) }; }), { duration: (path.length - 1) / 60 * 1000, easing: 'linear' });
        showFrameLater((path.length - 1) / 60 * 1000);
        spring.animations = [zoom].concat(follow);
        spring.started = zoom;
        zoom.onfinish = function(){
            if(spring.started === zoom) land();
        };
        // Start the page and title animations together after the first paint
        if(!waitFirstFrame) return releaseOverlay();
        var together = spring.animations.slice();
        together.forEach(function(animation){ animation.pause(); });
        spring.frame = requestAnimationFrame(function(){
            spring.frame = requestAnimationFrame(function(){
                spring.frame = 0;
                if(spring.started !== zoom) return;
                together.forEach(function(animation){ animation.play(); });
                releaseOverlay();
            });
        });
    }

    function releaseOverlay(){
        if(overlay) overlay.classList.remove('held');
    }

    // When reversing a zoom, keep both the position and the velocity of the spring
    function sync(){
        if(!spring.animations.length) return;
        var state = springAt((spring.started.currentTime || 0) / 1000);
        spring.now = state.now;
        spring.speed = state.speed;
        stopSpring();
        render();
    }

    function stopSpring(){
        pending = null;
        cancelAnimationFrame(spring.frame);
        spring.frame = 0;
        spring.animations.forEach(function(animation){ animation.cancel(); });
        spring.animations = [];
        spring.started = null;
    }

    function copy(state){
        var copied = {};
        for(var key in state) copied[key] = state[key];
        return copied;
    }

    function land(){
        stopSpring();
        spring.speed = { scale: 0, x: 0, y: 0 };
        spring.now = copy(spring.target);
        releaseOverlay();
        if(zoomedOut()){
            go('map');
            render();
            remap();
            if(!titlesFrame) showTitles();
            handToScroll();
        }else{
            go('page');
        }
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // State transitions. The zoom can reverse at any point
    //
    ////////////////////////////////////////////////////////////////////////

    function zoomedOut(){
        return state === 'opening' || state === 'map';
    }

    function go(next){
        var was = state;
        state = next;
        if(next === 'page') restorePage();
        html.classList.toggle('birdview_on', next !== 'page');
        updateButtons();
        if(was === 'page' && next !== 'page' && settings.callbackStart) preparing = settings.callbackStart();
        if(was !== 'page' && next === 'page' && settings.callbackEnd) settings.callbackEnd();
    }

    function restorePage(){
        nudging = false;
        endDrag();
        stopSpring();
        setLayout('page');
        body.style.transform = '';
        body.style.transition = '';
        body.style.transformOrigin = '';
        body.inert = false;
        hideOverlay();
        removeTitles();
        fadeFixedElements(false);
    }

    // Finish closing if the browser restores the page from its navigation cache
    function onPageShow(e){
        if(e.persisted && state === 'closing') land();
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Birdview methods
    //
    ////////////////////////////////////////////////////////////////////////

    birdview.toggle = function(){
        zoomedOut() ? exitBirdview() : enterBirdview();
    };

    birdview.pause = function(){
        paused = true;
        exitBirdview();
    };

    birdview.resume = function(){
        paused = false;
    };

    // Birdview has nothing to show when the whole page is already visible
    function pageFits(){
        var scroller = document.scrollingElement;
        return scroller.scrollHeight <= scroller.clientHeight;
    }

    function enterBirdview(){
        if(zoomedOut() || nudging || (state === 'page' && pageFits())) return;
        sync();
        var fromPage = state === 'page';
        if(fromPage) measurePage();
        origin.page = window.scrollY;
        go('opening');
        // Block clicks beneath the overlay before the first layout measurement.
        if(settings.overlay) body.inert = true;
        if(fromPage) measureEnds();
        var middle = windowSize().height / 2;
        var point = bodyPointAt(middle);
        turnedOnAt = performance.now();
        frameVisible = smallestWindowHeight();
        map = mapZoom();
        var height = setLayout('map', mapHeight());
        if(frameShown()) scrollAndHold(clampScroll(progressAt(origin.page) * (height - windowSize().height), height));
        else scrollAndHold(clampScroll(page.top + map.y + map.scale * point - middle, height));
        origin.map = window.scrollY;
        mapStill = false;
        showOverlay();
        fadeFixedElements(true);
        flyWhenReady(map);
        watch();
    }

    // A click sets the zoom center
    function exitBirdview(screenY){
        if(!zoomedOut()) return;
        endDrag();
        // Nothing has moved yet: stay exactly in place
        if(pending) screenY = windowSize().height / 2;
        sync();
        var anchor = screenY === undefined ? windowSize().height / 2 : screenY;
        var point = bodyPointAt(anchor);
        var scrollY;
        if(screenY === undefined && frameShown()) scrollY = pageScrollAt(frameGeometry().progress);
        go('closing');
        unwatch();
        fadeOverlay();
        var unmoved = screenY === undefined && Math.abs(window.scrollY - origin.map) < 1;
        var height = setLayout('map', pageHeight());
        if(scrollY !== undefined) scrollAndHold(clampScroll(scrollY, height));
        else scrollAndHold(unmoved ? origin.page : clampScroll(page.top + point - anchor, height));
        fly({ scale: 1, x: 0, y: 0 });
    }

    // Offset the page by the scroll distance to keep it still on screen
    function scrollAndHold(scrollY){
        var before = window.scrollY;
        window.scrollTo(window.scrollX, scrollY);
        spring.now.y += window.scrollY - before;
        render();
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Update while zoomed out
    //
    ////////////////////////////////////////////////////////////////////////

    var mappedFor = null;
    var mappedHeight = 0;

    function sizes(){
        return [html.clientWidth, body.offsetHeight].join();
    }

    function watch(){
        mappedFor = sizes();
        mappedHeight = window.innerHeight;
        watcher = new ResizeObserver(remap);
        watcher.observe(body);
        window.addEventListener('resize', remap, false);
        if(!scrollTimeline) window.addEventListener('scroll', placeFrame, { passive: true });
    }

    function unwatch(){
        if(watcher) watcher.disconnect();
        watcher = null;
        window.removeEventListener('resize', remap, false);
        window.removeEventListener('scroll', placeFrame, { passive: true });
    }

    function remap(){
        // Keep the page and labels on the same animation until the zoom lands.
        if(state !== 'map') return;
        var resized = sizes() !== mappedFor;
        if(!resized && window.innerHeight === mappedHeight) return;
        mappedHeight = window.innerHeight;
        frameVisible = smallestWindowHeight();
        // A change in viewport height alone may only affect the frame
        if(!resized && Math.abs(mapScale() - map.scale) < 0.0001) return placeFrame();
        mappedFor = sizes();
        var middle = windowSize().height / 2;
        var point = bodyPointAt(middle);
        // Keep the same point in the middle of the window as the page resizes
        if(html.clientWidth !== page.windowWidth){
            page.width = (parseFloat(page.width) + html.clientWidth - page.windowWidth) + 'px';
            page.offsetWidth += html.clientWidth - page.windowWidth;
            page.windowWidth = html.clientWidth;
            body.style.width = page.width;
        }
        spring.now = map = mapZoom();
        render();
        var height = mapHeight();
        html.style.height = Math.ceil(height) + 'px';
        window.scrollTo(window.scrollX, clampScroll(page.top + map.y + map.scale * point - middle, height));
        placeEdges();
        scheduleTitles();
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Events
    //
    ////////////////////////////////////////////////////////////////////////

    function onOverlayControl(target){
        return !!(overlay && overlay.contains(target) && target.closest('a, button'));
    }

    function eventHandler(e){
        if(paused) return;
        if(e.type === 'keydown'){
            var modifiers = e.ctrlKey || e.shiftKey || e.altKey || e.metaKey;
            var typing = e.target.closest && e.target.closest('input:not([type=button]), textarea, select, [contenteditable]');
            if(e.keyCode == settings.shortcut && !modifiers && !e.repeat && !typing){
                learn();
                birdview.toggle();
            }else if(e.key === 'Escape' && zoomedOut()){
                exitBirdview();
            }
        }

        if(e.type === 'click' && e.timeStamp < turnedOnAt) return;

        if(e.type === 'click'){
            if(e.target.closest('.birdview_toggle')){
                birdview.toggle();
            }else if(e.target.closest('#birdview_auto_generated_go_to_top') && state === 'page'){
                scrollToTop();
            }else if(zoomedOut() && !onOverlayControl(e.target)){
                exitBirdview(e.clientY);
            }
        }

        if(e.type === 'touchstart'){
            touch.moved = false;
            touch.began = e.timeStamp;
            // Inspired by reveal.js https://github.com/hakimel/reveal.js
            touch.startX = e.touches[0].clientX;
            touch.startY = e.touches[0].clientY;
            touch.count = e.touches.length;
            touch.pinch = null;
            touch.zoomed = !atNativeScale();
            if(e.touches.length === 2){
                touch.startSpan = distanceBetween({
                    x: e.touches[1].clientX,
                    y: e.touches[1].clientY
                },{
                    x: touch.startX,
                    y: touch.startY
                });
            }
        }

        // Tap to dive
        if(e.type === 'touchend' && zoomedOut() && touch.began >= turnedOnAt && !touch.moved && touch.count === 1 && e.changedTouches.length === 1){
            if(!onOverlayControl(e.target) && !e.target.closest('.birdview_toggle')){
                e.preventDefault();
                exitBirdview(touch.startY);
            }
        }

        if(e.type === 'touchmove'){
            touch.moved = true;
            if(touch.zoomed || !atNativeScale()) return;

            // Lock the pinch direction after 1px of movement and trigger the zoom after 30px
            if(e.touches.length === 2 && touch.count === 2){
                var currentSpan = distanceBetween({
                    x: e.touches[1].clientX,
                    y: e.touches[1].clientY
                },{
                    x: e.touches[0].clientX,
                    y: e.touches[0].clientY
                });
                var change = currentSpan - touch.startSpan;
                if(!touch.pinch && Math.abs(change) > 1) touch.pinch = change < 0 ? 'in' : 'out';
                if(touch.pinch === 'in'){
                    e.preventDefault();
                    if(change < -30 && !zoomedOut()){
                        learn();
                        enterBirdview();
                    }
                }else if(touch.pinch === 'out' && zoomedOut()){
                    e.preventDefault();
                    if(change > 30) exitBirdview((e.touches[0].clientY + e.touches[1].clientY) * 0.5);
                }
            }
        }
    }

    ////////////////////////////////////////////////////////////////////////
    //
    // Initialize
    //
    ////////////////////////////////////////////////////////////////////////

    function extend(defaults, options){
        var extended = {};
        var prop;
        for(prop in defaults){
            if(Object.prototype.hasOwnProperty.call(defaults, prop)) extended[prop] = defaults[prop];
        }
        for(prop in options){
            if(!Object.prototype.hasOwnProperty.call(options, prop)) continue;
            if(!Object.prototype.hasOwnProperty.call(defaults, prop)) console.warn('Birdview: unknown setting "' + prop + '"');
            extended[prop] = options[prop];
        }
        return extended;
    }

    birdview.init = function(options){
        if(!supports) return console.log('Birdview is not supported on this browser');
        birdview.destroy();
        settings = extend(defaults, options || {});
        if(settings.button) createButtons();

        if(settings.touch){
            document.addEventListener('touchstart', eventHandler, false);
            document.addEventListener('touchmove', eventHandler, {passive: false, capture: false});
            document.addEventListener('touchend', eventHandler, {passive: false, capture: false});
        }

        document.addEventListener('keydown', eventHandler, false);
        document.addEventListener('click', eventHandler, false);
        window.addEventListener('pageshow', onPageShow, false);
    };

    ////////////////////////////////////////////////////////////////////////
    //
    // Destroy
    //
    ////////////////////////////////////////////////////////////////////////

    birdview.destroy = function(){
        if(!settings) return;
        unwatch();
        go('page');
        paused = false;
        removeFades();
        removeInterface();

        if(settings.touch){
            document.removeEventListener('touchstart', eventHandler, false);
            document.removeEventListener('touchmove', eventHandler, {passive: false, capture: false});
            document.removeEventListener('touchend', eventHandler, {passive: false, capture: false});
        }

        document.removeEventListener('keydown', eventHandler, false);
        document.removeEventListener('click', eventHandler, false);
        window.removeEventListener('pageshow', onPageShow, false);

        settings = null;
    };

    return birdview;
});
