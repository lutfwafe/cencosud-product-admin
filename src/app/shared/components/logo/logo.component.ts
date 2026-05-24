import { Component, OnInit } from '@angular/core';
import { IonicModule } from '@ionic/angular';

import { addIcons } from 'ionicons';
import { shieldOutline } from 'ionicons/icons';

@Component({
  selector: 'app-logo',
  templateUrl: './logo.component.html',
  styleUrls: ['./logo.component.scss'],
  standalone: true,
  imports: [
    IonicModule
  ]
})
export class LogoComponent implements OnInit {

  constructor() {
    addIcons({ shieldOutline });
  }

  ngOnInit() { }

}
