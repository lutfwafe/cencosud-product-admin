import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { IonicModule } from '@ionic/angular';
import { SharedModule } from '../../shared/shared-module';
import { RouterModule } from '@angular/router';
import { FirebaseService } from 'src/app/services/firebase';
import { User } from 'src/app/models/user.model';
import { Utils } from 'src/app/services/utils';

@Component({
  selector: 'app-auth',
  templateUrl: './auth.page.html',
  styleUrls: ['./auth.page.scss'],
  standalone: true,
  imports: [
    IonicModule,
    CommonModule,
    FormsModule,
    ReactiveFormsModule,
    SharedModule,
    RouterModule
  ]
})
export class AuthPage implements OnInit {

  form = new FormGroup({
    email: new FormControl('', [Validators.required, Validators.email]),
    password: new FormControl('', [Validators.required])
  })

  FirebaseSvc = inject(FirebaseService);
  utilsSvc = inject(Utils)

  ngOnInit() { }

  async submit() {
    if (this.form.valid) {

      const loading = await this.utilsSvc.loading();
      await loading.present();



      this.FirebaseSvc.signIn(this.form.value as User).then(res => {

        this.getUserInfo(res.user.uid);
      }).catch(error => {
        console.log(error);

        this.utilsSvc.presentToast({
          message: error.message,
          duration: 2500,
          color: 'primary',
          position: 'middle',
          icon: 'alert-circle-outline'
        })

      }).finally(() => {
        loading.dismiss();
      })
    }
  }


  async getUserInfo(uid: string) {
    const loading = await this.utilsSvc.loading();
    await loading.present();

    let path = `users/${uid}`;

    this.FirebaseSvc.getDocument(path).then(async (user: any) => {

      if (user) {
        // Si el perfil ya existe en Firestore, entra directo
        this.utilsSvc.saveInLocalStorage('user', user);
        this.utilsSvc.routerLink('/main/home');
        this.form.reset();
      } else {
        // 👇 SI EL USUARIO ES NUEVO: Le creamos su perfil en Firestore automáticamente
        const email = this.form.value.email;
        const defaultName = email ? email.split('@')[0] : 'Usuario';

        const newProfile = {
          uid: uid,
          email: email,
          name: this.FirebaseSvc.getAuth().currentUser?.displayName || defaultName
        };

        // Guardamos en la base de datos y en el teléfono, y lo dejamos pasar
        await this.FirebaseSvc.setDocument(path, newProfile);
        this.utilsSvc.saveInLocalStorage('user', newProfile);
        this.utilsSvc.routerLink('/main/home');
        this.form.reset();
      }

    }).catch(error => {
      console.log(error);
      this.utilsSvc.presentToast({
        message: error.message,
        duration: 2500,
        color: 'primary',
        position: 'middle',
        icon: 'alert-circle-outline'
      });
    }).finally(() => {
      loading.dismiss();
    });
  }
}